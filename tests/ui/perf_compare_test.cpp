/*
 * Copyright (C) 2026 klogg contributors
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

// Qt-side counterpart of the web live benchmarks: same fixture, same pattern,
// same window and same growth rate, so the rows in tests/perf/perf-records.md
// can be read side by side. Runs only when KLOGG_PERF_COMPARE_FILE points at a
// log; otherwise it skips:
//   KLOGG_PERF_COMPARE_FILE=out/testdata/live-bench-800mb.log
//   KLOGG_PERF_COMPARE_PATTERN=ERROR
//   KLOGG_PERF_COMPARE_GROWTH_BYTES=134217728
//   KLOGG_PERF_COMPARE_GROWTH_SECONDS=300
//   KLOGG_PERF_COMPARE_GROWTH_PAYLOAD=out/tmp/perf/<run>/growth.bin
//   KLOGG_PERF_COMPARE_DRAG_STEPS=20
//   KLOGG_PERF_COMPARE_WINDOW=1440x900
//   KLOGG_PERF_COMPARE_REPORT=out/tmp/perf/<run>/qt-scenario.json
//   klogg_itests "[perf_compare]"

#include <algorithm>
#include <vector>

#include <catch2/catch.hpp>

#include <QByteArray>
#include <QElapsedTimer>
#include <QEvent>
#include <QFile>
#include <QFileInfo>
#include <QJsonDocument>
#include <QJsonObject>
#include <QObject>
#include <QString>
#include <QTimer>
#include <QWidget>

#include "perf_fixture.h"

#include "configuration.h"
#include "loadingstatus.h"

namespace {

// The Qt shell has no requestAnimationFrame: a 16 ms timer stands in for the
// frame clock the web benches sample, and paint events on the main view stand in
// for presented frames. Both are reported so the record table can label them
// instead of reading them as the same quantity.
class FrameSampler : public QObject {
public:
    explicit FrameSampler( QWidget* view )
        : view_( view )
    {
        tick_.setInterval( 16 );
        connect( &tick_, &QTimer::timeout, this, [ this ] {
            const auto now = clock_.elapsed();
            if ( last_ > 0 ) {
                intervals_.push_back( now - last_ );
            }
            last_ = now;
        } );
        if ( view_ != nullptr ) {
            view_->installEventFilter( this );
        }
    }

    ~FrameSampler() override
    {
        if ( view_ != nullptr ) {
            view_->removeEventFilter( this );
        }
    }

    void start()
    {
        intervals_.clear();
        paints_ = 0;
        last_ = 0;
        clock_.start();
        tick_.start();
    }

    void stop()
    {
        tick_.stop();
    }

    bool eventFilter( QObject* watched, QEvent* event ) override
    {
        if ( event->type() == QEvent::Paint ) {
            ++paints_;
        }
        return QObject::eventFilter( watched, event );
    }

    const std::vector<qint64>& intervals() const
    {
        return intervals_;
    }

    int paints() const
    {
        return paints_;
    }

private:
    QWidget* view_;
    QTimer tick_;
    QElapsedTimer clock_;
    qint64 last_ = 0;
    std::vector<qint64> intervals_;
    int paints_ = 0;
};

double percentile( std::vector<double> values, double p )
{
    if ( values.empty() ) {
        return 0.0;
    }
    std::sort( values.begin(), values.end() );
    const auto index
        = std::min( values.size() - 1, static_cast<size_t>( p * static_cast<double>( values.size() ) ) );
    return values[ index ];
}

QJsonObject summarizeTicks( const std::vector<qint64>& intervals, int paints, double seconds )
{
    std::vector<double> values;
    values.reserve( intervals.size() );
    double total = 0.0;
    double maxMs = 0.0;
    int over20ms = 0;
    int over50ms = 0;
    for ( const auto interval : intervals ) {
        const auto value = static_cast<double>( interval );
        values.push_back( value );
        total += value;
        maxMs = std::max( maxMs, value );
        if ( interval > 20 ) {
            ++over20ms;
        }
        if ( interval > 50 ) {
            ++over50ms;
        }
    }

    QJsonObject object;
    object.insert( "ticks", static_cast<int>( intervals.size() ) );
    object.insert( "fps",
                   total > 0 ? static_cast<double>( intervals.size() ) * 1000.0 / total : 0.0 );
    object.insert( "intervalP50", percentile( values, 0.5 ) );
    object.insert( "intervalP95", percentile( values, 0.95 ) );
    object.insert( "intervalMax", maxMs );
    object.insert( "over20ms", over20ms );
    object.insert( "over50ms", over50ms );
    object.insert( "paints", paints );
    object.insert( "paintsPerSec", seconds > 0 ? static_cast<double>( paints ) / seconds : 0.0 );
    return object;
}

// Appends to the fixture at a fixed rate, the way the web benches grow theirs.
class GrowthWriter : public QObject {
public:
    // payloadPath, when it opens, holds the exact bytes the web benches append,
    // so both shells reindex the same lines during growth
    GrowthWriter( const QString& path, qint64 totalBytes, int seconds,
                  const QString& payloadPath = {} )
        : path_( path )
        , totalBytes_( totalBytes )
        , seconds_( seconds )
    {
        if ( !payloadPath.isEmpty() ) {
            payload_.setFileName( payloadPath );
            if ( payload_.open( QIODevice::ReadOnly ) ) {
                totalBytes_ = payload_.size();
            }
        }
        connect( &timer_, &QTimer::timeout, this, &GrowthWriter::appendChunk );
    }

    void start()
    {
        clock_.start();
        timer_.start( 100 );
    }

    void stop()
    {
        timer_.stop();
    }

    bool done() const
    {
        return written_ >= totalBytes_
               || clock_.elapsed() >= static_cast<qint64>( seconds_ ) * 1000;
    }

    qint64 lines() const
    {
        return lines_;
    }

    bool usesPayload() const
    {
        return payload_.isOpen();
    }

    qint64 bytes() const
    {
        return written_;
    }

private:
    static QByteArray makeLine( qint64 seq )
    {
        return QByteArrayLiteral( "2026-12-06T12:00:00.000Z INFO  [perf] growth seq=" )
               + QByteArray::number( seq ).rightJustified( 12, '0' )
               + QByteArrayLiteral( " payload\n" );
    }

    void appendChunk()
    {
        const auto remaining = totalBytes_ - written_;
        if ( remaining <= 0 ) {
            return;
        }

        const auto ticks = std::max( 1, seconds_ * 10 );
        const auto chunk = std::min<qint64>( remaining, std::max<qint64>( 1, totalBytes_ / ticks ) );

        QByteArray buffer;
        qint64 newLines = 0;
        if ( payload_.isOpen() ) {
            buffer = payload_.read( chunk );
            // Whole lines only: a chunk boundary must not split a line the web
            // benches appended whole
            while ( !buffer.isEmpty() && !buffer.endsWith( '\n' ) && !payload_.atEnd() ) {
                const auto extra = payload_.read( 4096 );
                if ( extra.isEmpty() ) {
                    break;
                }
                const auto newline = extra.indexOf( '\n' );
                if ( newline < 0 ) {
                    buffer += extra;
                    continue;
                }
                buffer += extra.left( newline + 1 );
                payload_.seek( payload_.pos() - ( extra.size() - newline - 1 ) );
            }
            newLines = buffer.count( '\n' );
        } else {
            while ( buffer.size() < chunk ) {
                buffer.append( makeLine( lines_ + newLines ) );
                ++newLines;
            }
        }

        QFile file( path_ );
        if ( !file.open( QIODevice::Append ) ) {
            return;
        }
        const auto written = file.write( buffer );
        file.close();
        if ( written > 0 ) {
            written_ += written;
            lines_ += newLines;
        }
    }

    QString path_;
    QFile payload_;
    qint64 totalBytes_;
    int seconds_;
    QTimer timer_;
    QElapsedTimer clock_;
    qint64 written_ = 0;
    qint64 lines_ = 0;
};

struct GrowthSample {
    qint64 tMs;
    qint64 appendedLines;
    qint64 viewLines;
};

// How long after the bytes were written did the view know about them, at every
// 5% milestone of the appended range.
QJsonObject summarizeEngineLag( const std::vector<GrowthSample>& samples, qint64 baselineLines,
                                qint64 appendedLines )
{
    constexpr int Milestones = 20;
    std::vector<double> lags;
    for ( int k = 1; k <= Milestones; ++k ) {
        const auto target = baselineLines + appendedLines * k / Milestones;
        qint64 appendedAt = -1;
        qint64 viewAt = -1;
        for ( const auto& sample : samples ) {
            if ( appendedAt < 0 && baselineLines + sample.appendedLines >= target ) {
                appendedAt = sample.tMs;
            }
            if ( viewAt < 0 && sample.viewLines >= target ) {
                viewAt = sample.tMs;
            }
        }
        if ( appendedAt >= 0 && viewAt >= 0 ) {
            lags.push_back( static_cast<double>( viewAt - appendedAt ) );
        }
    }

    QJsonObject object;
    object.insert( "n", static_cast<int>( lags.size() ) );
    object.insert( "p50", percentile( lags, 0.5 ) );
    object.insert( "p95", percentile( lags, 0.95 ) );
    object.insert( "max", lags.empty() ? 0.0 : *std::max_element( lags.begin(), lags.end() ) );
    return object;
}

int envInt( const char* name, int fallback )
{
    const auto value = qEnvironmentVariableIntValue( name );
    return value > 0 ? value : fallback;
}

} // namespace

TEST_CASE( "perf compare: load, search, drag and growth on the shared fixture",
           "[perf_compare]" )
{
    const auto file = qEnvironmentVariable( "KLOGG_PERF_COMPARE_FILE" );
    if ( file.isEmpty() || !QFileInfo::exists( file ) ) {
        QSKIP( "KLOGG_PERF_COMPARE_FILE is not set or missing" );
    }

    const auto pattern = qEnvironmentVariableIsSet( "KLOGG_PERF_COMPARE_PATTERN" )
        ? qEnvironmentVariable( "KLOGG_PERF_COMPARE_PATTERN" )
        : QStringLiteral( "ERROR" );
    const auto growthBytes = static_cast<qint64>( envInt( "KLOGG_PERF_COMPARE_GROWTH_BYTES", 134217728 ) );
    const auto growthSeconds = envInt( "KLOGG_PERF_COMPARE_GROWTH_SECONDS", 300 );
    const auto dragSteps = envInt( "KLOGG_PERF_COMPARE_DRAG_STEPS", 20 );
    const auto windowSpec = qEnvironmentVariable( "KLOGG_PERF_COMPARE_WINDOW" );
    const auto growthPayload = qEnvironmentVariable( "KLOGG_PERF_COMPARE_GROWTH_PAYLOAD" );
    REQUIRE( ( growthPayload.isEmpty() || QFileInfo::exists( growthPayload ) ) );

    int windowWidth = 1440;
    int windowHeight = 900;
    const auto separator = windowSpec.indexOf( QLatin1Char( 'x' ) );
    if ( separator > 0 ) {
        windowWidth = windowSpec.left( separator ).toInt();
        windowHeight = windowSpec.mid( separator + 1 ).toInt();
    }

    klogg_perf::CrawlerFixture fixture;

    QElapsedTimer loadClock;
    loadClock.start();
    REQUIRE( fixture.openFile( file, 1, true ) );
    const auto loadMs = loadClock.elapsed();
    const auto baselineLines = static_cast<qint64>( fixture.crawler.mainLines().get() );

    // Same window as the web benches: the drag range and the visible row count
    // both depend on it.
    fixture.window->resize( windowWidth, windowHeight );
    QTest::qWait( 300 );

    // The overview re-reads every line of the file while a search runs, which
    // starves the search on a file this size; the web shell has no overview, so
    // the comparison runs without it.
    auto& config = Configuration::get();
    config.setOverviewVisible( false );
    fixture.crawler.crawler->applyConfiguration();
    QTest::qWait( 200 );

    QJsonObject meta;
    meta.insert( "file", file );
    meta.insert( "pattern", pattern );
    meta.insert( "window", QStringLiteral( "%1x%2" ).arg( windowWidth ).arg( windowHeight ) );
    meta.insert( "growthBytes", growthBytes );
    meta.insert( "growthSeconds", growthSeconds );
    meta.insert( "growthPayload", growthPayload );
    meta.insert( "overviewVisible", config.isOverviewVisible() );
    meta.insert( "dragSteps", dragSteps );
    meta.insert( "tickIntervalMs", 16 );
    meta.insert( "growthSampleIntervalMs", 250 );

    QJsonObject report;
    report.insert( "meta", meta );

    QJsonObject open;
    open.insert( "wallMs", static_cast<double>( loadMs ) );
    open.insert( "totalLines", static_cast<double>( baselineLines ) );
    report.insert( "open", open );

    // Chip mode hides the plain search edit by default, and the harness types
    // the pattern into it.
    fixture.crawler.crawler->setChipMode( false );
    QTest::qWait( 200 );

    // A search that stalls behind the overview's full pull is a hang, not a slow
    // search: interrupt it, let the overview settle and try once more. The
    // attempt count goes into the report so a stall stays visible next to the
    // number.
    int searchAttempts = 0;
    bool searchFinished = false;
    qint64 searchMs = 0;
    while ( !searchFinished && searchAttempts < 2 ) {
        searchAttempts += 1;
        QElapsedTimer searchClock;
        searchClock.start();
        searchFinished
            = fixture.crawler.runSearchAndWait( pattern, searchAttempts == 1 ? 60000 : 300000 );
        searchMs = searchClock.elapsed();
        if ( !searchFinished ) {
            QTest::qWait( 2000 );
        }
    }
    REQUIRE( searchFinished );
    const auto matches = static_cast<qint64>( fixture.crawler.filteredLines().get() );

    QJsonObject search;
    search.insert( "wallMs", static_cast<double>( searchMs ) );
    search.insert( "matches", static_cast<double>( matches ) );
    search.insert( "attempts", searchAttempts );
    report.insert( "search", search );

    FrameSampler dragSampler( fixture.crawler.mainView() );
    QElapsedTimer dragClock;
    dragClock.start();
    dragSampler.start();
    const int dragMin = fixture.crawler.height() / 4;
    const int dragMax = fixture.crawler.height() * 3 / 4;
    for ( int i = 0; i < dragSteps; ++i ) {
        const int pos = dragMin + ( dragMax - dragMin ) * ( i % 10 ) / 9;
        fixture.crawler.dragSplitter( pos );
        QTest::qWait( 30 );
    }
    dragSampler.stop();
    const auto dragSeconds = static_cast<double>( dragClock.elapsed() ) / 1000.0;

    QJsonObject drag;
    drag.insert( "ticks", summarizeTicks( dragSampler.intervals(), dragSampler.paints(), dragSeconds ) );
    report.insert( "drag", drag );

    int reindexCount = 0;
    const auto reindexConnection
        = QObject::connect( fixture.crawler.crawler, &CrawlerWidget::loadingFinished,
                            fixture.crawler.crawler, [ &reindexCount ]( LoadingStatus ) {
                                ++reindexCount;
                            } );

    FrameSampler growthSampler( fixture.crawler.mainView() );
    GrowthWriter writer( file, growthBytes, growthSeconds, growthPayload );
    REQUIRE( ( growthPayload.isEmpty() || writer.usesPayload() ) );
    QElapsedTimer growthClock;
    growthClock.start();
    growthSampler.start();
    writer.start();

    std::vector<GrowthSample> samples;
    while ( !writer.done() ) {
        QTest::qWait( 250 );
        samples.push_back( { growthClock.elapsed(), writer.lines(),
                             static_cast<qint64>( fixture.crawler.mainLines().get() ) } );
    }

    writer.stop();
    growthSampler.stop();
    QObject::disconnect( reindexConnection );
    const auto growthSpanSeconds = static_cast<double>( growthClock.elapsed() ) / 1000.0;

    QJsonObject growth;
    growth.insert( "appendedBytes", static_cast<double>( writer.bytes() ) );
    growth.insert( "appendedLines", static_cast<double>( writer.lines() ) );
    growth.insert( "finalViewLines",
                   static_cast<double>( fixture.crawler.mainLines().get() ) );
    growth.insert( "reindexCount", reindexCount );
    const auto engineLag = summarizeEngineLag( samples, baselineLines, writer.lines() );
    growth.insert( "engineLagMs", engineLag );
    growth.insert( "ticks", summarizeTicks( growthSampler.intervals(), growthSampler.paints(),
                                           growthSpanSeconds ) );
    report.insert( "growth", growth );

    QJsonObject follow;
    follow.insert( "activeAtEnd",
                   fixture.crawler.mainView() != nullptr
                       && fixture.crawler.mainView()->isFollowEnabled() );
    report.insert( "follow", follow );

    const auto reportPath = qEnvironmentVariable( "KLOGG_PERF_COMPARE_REPORT" );
    if ( !reportPath.isEmpty() ) {
        QFile out( reportPath );
        REQUIRE( out.open( QIODevice::WriteOnly | QIODevice::Truncate ) );
        out.write( QJsonDocument( report ).toJson( QJsonDocument::Indented ) );
    }

    LOG_WARNING << "perf_compare load " << loadMs << " ms, search " << searchMs
                << " ms, matches " << matches << ", engine lag p95 "
                << engineLag.value( "p95" ).toDouble() << " ms";
}
