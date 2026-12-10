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

#ifndef KLOGG_TESTS_PERF_FIXTURE_H
#define KLOGG_TESTS_PERF_FIXTURE_H

#include <memory>

#include <QEventLoop>
#include <QSignalSpy>
#include <QString>
#include <QTest>
#include <QTimer>

#include "test_utils.h"

#include "klogg/api.h"

#include "abstractlogview.h"
#include "apisession.h"
#include "crawlerwidget.h"
#include "log.h"
#include "log_qt.h"
#include "mainwindow.h"
#include "session.h"
#include "tabbedcrawlerwidget.h"
#include "uitracing.h"

namespace klogg_perf {

// Tag type of the CrawlerWidget test accessor. It lives in a named namespace so
// every translation unit that includes this header shares one specialization.
struct CrawlerAccess;

// Perfetto event names must be static strings, so the marker is a macro: the
// literal stays at the call site. Instant marker first, wall-clock log
// second: the marker is what the trace slicing keys on
#define PHASE_MARKER( name )                                                                       \
    do {                                                                                           \
        KLOGG_UI_TRACE_INSTANT( name );                                                            \
        LOG_WARNING << "perf_repro phase: " name;                                                  \
    } while ( false )

} // namespace klogg_perf

template <>
struct CrawlerWidget::access_by<klogg_perf::CrawlerAccess> {
    // Non-owning: the crawler is owned by the MainWindow tab widget
    CrawlerWidget* crawler = nullptr;

    bool isLoadingFinished() const
    {
        return !crawler->loadingInProgress_;
    }

    LinesCount mainLines() const
    {
        return static_cast<const AbstractLogView*>( crawler->logMainView_ )->getNbLine();
    }

    LinesCount filteredLines() const
    {
        return static_cast<const AbstractLogView*>( crawler->filteredView_ )->getNbLine();
    }

    int height() const
    {
        return crawler->height();
    }

    AbstractLogView* mainView() const
    {
        return crawler->logMainView_;
    }

    // Drag the main/filtered splitter handle (moveSplitter is protected on
    // QSplitter; a friend of CrawlerWidget reaches it through the crawler)
    void dragSplitter( int pos )
    {
        crawler->moveSplitter( pos, 1 );
    }

    // Click Search and wait for the fresh SearchId to reach 100% on the API.
    // False means the search did not finish in time: a partial result is not a
    // measurement, so the caller has to fail instead of recording it.
    bool runSearchAndWait( const QString& pattern, int timeoutMs = 300000 )
    {
        const auto previousSearch = crawler->currentSearchId_;
        crawler->searchLineEdit_->clearEditText();
        QTest::keyClicks( crawler->searchLineEdit_, pattern );
        PHASE_MARKER( "search:click" );
        QTest::mouseClick( crawler->searchButton_, Qt::LeftButton );

        const auto finished = waitUiState(
            [ & ] {
                const auto& current = crawler->currentSearchId_;
                if ( !current || current == previousSearch ) {
                    return false;
                }
                const auto progress = klogg::ui::apiSession().searchProgress( *current );
                return progress && progress->progress >= 1.0f;
            },
            timeoutMs );
        PHASE_MARKER( "search:done" );
        return finished;
    }
};

namespace klogg_perf {

struct CrawlerFixture {
    std::shared_ptr<Session> appSession = std::make_shared<Session>();
    std::unique_ptr<MainWindow> window;
    CrawlerWidget::access_by<CrawlerAccess> crawler;

    bool openFile( const QString& fileName, LinesCount::UnderlyingType minExpectedLines,
                   bool follow = false )
    {
        WindowSession windowSession{ appSession, "PerfRepro", 0 };
        window.reset( new MainWindow( windowSession ) );
        window->resize( 1280, 800 );
        window->show();
        QTest::qWait( 200 );

        // Run the load inside the event loop like the mainwindow harness
        QEventLoop loop;
        QTimer::singleShot( 0, window.get(), [ this, &fileName, &loop, follow ] {
            window->loadInitialFile( fileName, follow );
            loop.quit();
        } );
        loop.exec();

        auto* tabs = window->findChild<TabbedCrawlerWidget*>();
        if ( tabs == nullptr || !waitUiState( [ & ] { return tabs->count() == 1; } ) ) {
            LOG_ERROR << "no crawler tab after load";
            return false;
        }

        crawler.crawler = qobject_cast<CrawlerWidget*>( tabs->widget( 0 ) );
        if ( crawler.crawler == nullptr ) {
            LOG_ERROR << "tab widget is not a CrawlerWidget";
            return false;
        }

        return waitUiState(
                   [ & ] { return crawler.mainLines().get() >= minExpectedLines; }, 300000 )
               && waitUiState( [ & ] { return crawler.isLoadingFinished(); }, 300000 );
    }
};

} // namespace klogg_perf

#endif
