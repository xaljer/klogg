/*
 * Copyright (C) 2026 Anton Filimonov and other contributors
 *
 * This file is part of klogg.
 *
 * klogg is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 *
 * klogg is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with klogg.  If not, see <http://www.gnu.org/licenses/>.
 */

#include "compositelogdata.h"

#include <algorithm>
#include <limits>
#include <utility>

#include "logfiltereddata.h"

namespace {
constexpr auto kOutOfRangeLine = "KLOGG WARNING: line number out of range";
}

CompositeLogData::CompositeLogData( std::vector<Segment> segments, PostTarget postTarget,
                                    LogDataCallbacks callbacks,
                                    std::shared_ptr<EngineOptionsHolder> optionsHolder )
    : segments_( std::move( segments ) )
    , postTarget_( std::move( postTarget ) )
    , errorHandler_( std::move( callbacks.onError ) )
    , optionsHolder_( std::move( optionsHolder ) )
{
    for ( auto& segment : segments_ ) {
        segment.firstLine = totalLines_;
        segment.lineCount = segment.data ? segment.data->getNbLine() : 0_lcount;
        totalLines_ += segment.lineCount;
        if ( segment.data ) {
            maxLength_ = std::max( maxLength_, segment.data->getMaxLength() );
            const auto bytes = segment.data->getFileSize();
            if ( bytes > 0 ) {
                totalBytes_ = totalBytes_ > std::numeric_limits<int64_t>::max() - bytes
                                  ? std::numeric_limits<int64_t>::max()
                                  : totalBytes_ + bytes;
            }
        }
    }
}

CompositeLogData::~CompositeLogData() = default;

std::size_t CompositeLogData::segmentCount() const
{
    return segments_.size();
}

const CompositeLogData::Segment& CompositeLogData::segmentAt( std::size_t index ) const
{
    return segments_.at( index );
}

std::size_t CompositeLogData::segmentIndexFor( uint64_t line ) const
{
    const auto it = std::upper_bound( segments_.begin(), segments_.end(), line,
                                      []( uint64_t value, const Segment& segment ) {
                                          return value < segment.firstLine.get();
                                      } );
    if ( it == segments_.begin() ) {
        return 0;
    }
    return static_cast<std::size_t>( std::distance( segments_.begin(), it ) ) - 1;
}

std::string CompositeLogData::doGetLineString( LineNumber line ) const
{
    const auto raw = line.get();
    if ( raw >= totalLines_.get() ) {
        return kOutOfRangeLine;
    }
    const auto& segment = segments_[ segmentIndexFor( raw ) ];
    return segment.data->getLineString( LineNumber( raw - segment.firstLine.get() ) );
}

std::string CompositeLogData::doGetExpandedLineString( LineNumber line ) const
{
    const auto raw = line.get();
    if ( raw >= totalLines_.get() ) {
        return kOutOfRangeLine;
    }
    const auto& segment = segments_[ segmentIndexFor( raw ) ];
    return segment.data->getExpandedLineString( LineNumber( raw - segment.firstLine.get() ) );
}

klogg::vector<std::string> CompositeLogData::doGetLines( LineNumber firstLine,
                                                         LinesCount number ) const
{
    klogg::vector<std::string> result;
    if ( number.get() == 0 || firstLine.get() >= totalLines_.get() ) {
        return result;
    }
    const auto endLine
        = std::min( totalLines_.get(), firstLine.get() + number.get() );
    result.reserve( static_cast<std::size_t>( endLine - firstLine.get() ) );
    auto line = firstLine.get();
    while ( line < endLine ) {
        const auto& segment = segments_[ segmentIndexFor( line ) ];
        const auto segmentEnd = segment.firstLine.get() + segment.lineCount.get();
        const auto partEnd = std::min( endLine, segmentEnd );
        auto part = segment.data->getLines(
            LineNumber( line - segment.firstLine.get() ),
            LinesCount( partEnd - line ) );
        result.insert( result.end(), std::make_move_iterator( part.begin() ),
                       std::make_move_iterator( part.end() ) );
        line = partEnd;
    }
    return result;
}

klogg::vector<std::string> CompositeLogData::doGetExpandedLines( LineNumber firstLine,
                                                                 LinesCount number ) const
{
    klogg::vector<std::string> result;
    if ( number.get() == 0 || firstLine.get() >= totalLines_.get() ) {
        return result;
    }
    const auto endLine
        = std::min( totalLines_.get(), firstLine.get() + number.get() );
    result.reserve( static_cast<std::size_t>( endLine - firstLine.get() ) );
    auto line = firstLine.get();
    while ( line < endLine ) {
        const auto& segment = segments_[ segmentIndexFor( line ) ];
        const auto segmentEnd = segment.firstLine.get() + segment.lineCount.get();
        const auto partEnd = std::min( endLine, segmentEnd );
        auto part = segment.data->getExpandedLines(
            LineNumber( line - segment.firstLine.get() ),
            LinesCount( partEnd - line ) );
        result.insert( result.end(), std::make_move_iterator( part.begin() ),
                       std::make_move_iterator( part.end() ) );
        line = partEnd;
    }
    return result;
}

LineNumber CompositeLogData::doGetLineNumber( LineNumber index ) const
{
    return index;
}

LinesCount CompositeLogData::doGetNbLine() const
{
    return totalLines_;
}

LineLength CompositeLogData::doGetMaxLength() const
{
    return maxLength_;
}

LineLength CompositeLogData::doGetLineLength( LineNumber line ) const
{
    const auto raw = line.get();
    if ( raw >= totalLines_.get() ) {
        return 0_length;
    }
    const auto& segment = segments_[ segmentIndexFor( raw ) ];
    return segment.data->getLineLength( LineNumber( raw - segment.firstLine.get() ) );
}

bool CompositeLogData::doSetDisplayEncoding( const char* )
{
    // Each segment keeps its own detected decoder. A document-wide forced
    // encoding is deliberately not offered in the first version.
    return false;
}

std::optional<klogg::Encoding> CompositeLogData::doGetDisplayEncoding() const
{
    return std::nullopt;
}

int64_t CompositeLogData::getFileSize() const
{
    return totalBytes_;
}

std::unique_ptr<LogFilteredData> CompositeLogData::getNewFilteredData() const
{
    return std::make_unique<LogFilteredData>( this, postTarget_, errorHandler_, optionsHolder_ );
}

void CompositeLogData::doAttachReader() const
{
    for ( const auto& segment : segments_ ) {
        if ( segment.data ) {
            segment.data->attachReader();
        }
    }
}

void CompositeLogData::doDetachReader() const
{
    for ( auto it = segments_.rbegin(); it != segments_.rend(); ++it ) {
        if ( it->data ) {
            it->data->detachReader();
        }
    }
}

klogg::vector<std::string> CompositeLogData::getLinesForLineNumbers(
    const klogg::vector<LineNumber>& lines ) const
{
    klogg::vector<std::string> result( lines.size() );
    using Request = std::pair<std::size_t, LineNumber>;
    std::vector<std::vector<Request>> buckets( segments_.size() );
    for ( std::size_t i = 0; i < lines.size(); ++i ) {
        const auto raw = lines[ i ].get();
        if ( raw >= totalLines_.get() ) {
            result[ i ] = kOutOfRangeLine;
            continue;
        }
        const auto index = segmentIndexFor( raw );
        buckets[ index ].push_back( { i, LineNumber( raw - segments_[ index ].firstLine.get() ) } );
    }
    for ( std::size_t index = 0; index < segments_.size(); ++index ) {
        if ( buckets[ index ].empty() || !segments_[ index ].data ) {
            continue;
        }
        klogg::vector<LineNumber> localLines;
        localLines.reserve( buckets[ index ].size() );
        for ( const auto& request : buckets[ index ] ) {
            localLines.push_back( request.second );
        }
        auto decoded = segments_[ index ].data->getLinesForLineNumbers( localLines );
        for ( std::size_t i = 0; i < buckets[ index ].size(); ++i ) {
            result[ buckets[ index ][ i ].first ] = std::move( decoded[ i ] );
        }
    }
    return result;
}

std::vector<LogLineSource::RawLines>
CompositeLogData::getLinesRawChunks( LineNumber firstLine, LinesCount number ) const
{
    std::vector<RawLines> chunks;
    if ( number.get() == 0 || firstLine.get() >= totalLines_.get() ) {
        return chunks;
    }
    const auto remaining = totalLines_.get() - firstLine.get();
    const auto requested = std::min( number.get(), remaining );
    const auto endLine = firstLine.get() + requested;
    auto line = firstLine.get();
    while ( line < endLine ) {
        const auto index = segmentIndexFor( line );
        const auto& segment = segments_[ index ];
        const auto segmentEnd = segment.firstLine.get() + segment.lineCount.get();
        const auto partEnd = std::min( endLine, segmentEnd );
        if ( segment.data ) {
            auto raw = segment.data->getLinesRaw(
                LineNumber( line - segment.firstLine.get() ),
                LinesCount( partEnd - line ) );
            if ( !raw.endOfLines.empty() ) {
                raw.startLine = LineNumber( line );
                chunks.push_back( std::move( raw ) );
            }
        }
        line = partEnd;
    }
    return chunks;
}
