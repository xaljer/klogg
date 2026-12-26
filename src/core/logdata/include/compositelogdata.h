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

#ifndef COMPOSITELOGDATA_H
#define COMPOSITELOGDATA_H

#include <cstdint>
#include <memory>
#include <string>
#include <vector>

#include "logdata.h"

// Presents a fixed snapshot of several indexed files as one line-addressable
// document. The sources are held by shared_ptr, so the composite owns the
// snapshots and no copy of the log bytes is made. Reads are delegated to the
// segment containing each global line; search consumes each segment's native
// raw blocks without re-encoding them.
class CompositeLogData final : public LogLineSource {
public:
    struct Segment {
        std::shared_ptr<LogData> data;
        std::string path;
        LinesCount firstLine = 0_lcount;
        LinesCount lineCount = 0_lcount;
    };

    CompositeLogData( std::vector<Segment> segments, PostTarget postTarget,
                      LogDataCallbacks callbacks = {},
                      std::shared_ptr<EngineOptionsHolder> optionsHolder = {} );
    ~CompositeLogData() override;

    std::size_t segmentCount() const;
    const Segment& segmentAt( std::size_t index ) const;

    std::vector<RawLines> getLinesRawChunks( LineNumber first,
                                             LinesCount number ) const override;
    klogg::vector<std::string> getLinesForLineNumbers(
        const klogg::vector<LineNumber>& lines ) const override;
    int64_t getFileSize() const override;
    std::unique_ptr<LogFilteredData> getNewFilteredData() const override;

private:
    std::string doGetLineString( LineNumber line ) const override;
    std::string doGetExpandedLineString( LineNumber line ) const override;
    klogg::vector<std::string> doGetLines( LineNumber first, LinesCount number ) const override;
    klogg::vector<std::string> doGetExpandedLines( LineNumber first,
                                                   LinesCount number ) const override;
    LineNumber doGetLineNumber( LineNumber index ) const override;
    LinesCount doGetNbLine() const override;
    LineLength doGetMaxLength() const override;
    LineLength doGetLineLength( LineNumber line ) const override;
    bool doSetDisplayEncoding( const char* encoding ) override;
    std::optional<klogg::Encoding> doGetDisplayEncoding() const override;
    void doAttachReader() const override;
    void doDetachReader() const override;

    std::size_t segmentIndexFor( uint64_t line ) const;
    std::vector<Segment> segments_;
    PostTarget postTarget_;
    EngineErrorHandler errorHandler_;
    std::shared_ptr<EngineOptionsHolder> optionsHolder_;
    LinesCount totalLines_ = 0_lcount;
    LineLength maxLength_ = 0_length;
    int64_t totalBytes_ = 0;
};

#endif
