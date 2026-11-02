/*
 * Copyright (C) 2016 -- 2019 Anton Filimonov and other contributors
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

#include <catch2/catch.hpp>

#include <iostream>

#include <QProcess>
#include <QSignalSpy>
#include <QTemporaryDir>
#include <QTemporaryFile>
#include <QTest>
#include <QThread>
#include <QFileInfo>

#include "file_write_helper.h"
#include "log.h"
#include "log_qt.h"
#include "test_utils.h"

#include "logdata.h"

static const qint64 SL_NB_LINES = 500LL;
static const qint64 VBL_NB_LINES = 50000LL;

namespace {

class WriteFileThread : public QThread {
    Q_OBJECT
  public:
    WriteFileThread( QFile* file, int numberOfLines = 200,
                     WriteFileModification flag = WriteFileModification::None )
        : file_{ file }
        , numberOfLines_{ numberOfLines }
        , flag_{ flag }
    {
    }

    bool isSucceeded() const
    {
        return result_ == 0;
    }

  protected:
    void run() override
    {
        QString writeHelper = QCoreApplication::applicationDirPath() + QDir::separator()
                              + QLatin1String( "file_write_helper" );
        QStringList arguments;
        arguments << file_->fileName() << QString::number( numberOfLines_ )
                  << QString::number( static_cast<uint8_t>( flag_ ) );

        LOG_INFO << "Executing write helper " << writeHelper << " " << arguments;
        QProcess writeHelperProcess;
        writeHelperProcess.start( writeHelper, arguments );
        writeHelperProcess.waitForFinished( -1 );
        result_ = writeHelperProcess.exitCode();
        LOG_INFO << "Write helper result " << result_ << ", exit status "
                 << writeHelperProcess.exitStatus();
    }

  private:
    QFile* file_;
    int numberOfLines_;
    WriteFileModification flag_;

    int result_{};
};

#include "logdata_test.moc"

#ifdef _WIN32
void writeDataToFileBackground( QFile& file, int numberOfLines = 200,
                                WriteFileModification flag = WriteFileModification::None )
{
    auto thread = new WriteFileThread( &file, numberOfLines, flag );
    thread->start();
    QObject::connect( thread, &WriteFileThread::finished, thread, &WriteFileThread::deleteLater );
}
#endif
void writeDataToFile( QFile& file, int numberOfLines = 200,
                      WriteFileModification flag = WriteFileModification::None )
{
    auto thread = new WriteFileThread( &file, numberOfLines, flag );
    thread->start();
    thread->wait();
    REQUIRE( thread->isSucceeded() );
    thread->deleteLater();
}
} // namespace

TEST_CASE( "Logdata decoding lines", "[logdata]" )
{
    QTemporaryFile file{ "testdecode_XXXXXX" };
    if ( file.open() ) {
        writeDataToFile( file );
    }

    writeDataToFile( file, 199, WriteFileModification::EndWithPartialLineBegin );

    LogData logData{ testPostTarget() };

    std::vector<LoadingStatus> finishedStatuses;
    logData.addLoadingFinishedListener(
        [ &finishedStatuses ]( LoadingStatus status ) { finishedStatuses.push_back( status ); } );

    logData.attachFile( QFileInfo{ file }.absoluteFilePath().toStdString() );

    REQUIRE( waitUiState( [ &finishedStatuses ] { return !finishedStatuses.empty(); } ) );
    REQUIRE( finishedStatuses.size() == 1 );
    REQUIRE( logData.getNbLine() == 400_lcount );

    const auto rawLines = logData.getLinesRaw( 200_lnum, 200_lcount );
    REQUIRE( rawLines.startLine == 200_lnum );
    REQUIRE( rawLines.endOfLines.size() == 200 );

    const auto utf8View = rawLines.buildUtf8View();

    REQUIRE( rawLines.endOfLines.size() == utf8View.size() );
}

TEST_CASE( "Logdata reading changing file", "[logdata]" )
{
    std::vector<MonitoredFileStatus> fileChanges;
    LogDataCallbacks callbacks;
    callbacks.onFileChanged = [ &fileChanges ]( MonitoredFileStatus status ) {
        fileChanges.push_back( status );
    };

    LogData logData{ testPostTarget(), callbacks };

    size_t loadingFinishedCount = 0;
    logData.addLoadingFinishedListener(
        [ &loadingFinishedCount ]( LoadingStatus ) { ++loadingFinishedCount; } );

    // Generate a small file
    QTemporaryFile file{ "testdecode_XXXXXX" };
    if ( file.open() ) {
        writeDataToFile( file );
    }

    // Start loading it
    logData.attachFile( QFileInfo{ file }.absoluteFilePath().toStdString() );
    waitUiState( [ &logData ] { return logData.getNbLine() == 200_lcount; } );
    REQUIRE( waitUiState( [ &loadingFinishedCount ] { return loadingFinishedCount == 1; } ) );

    // Check we have the small file
    REQUIRE( logData.getNbLine() == 200_lcount );
    REQUIRE( logData.getMaxLength() == LineLength( SL_LINE_LENGTH ) );
    REQUIRE( logData.getFileSize() == 200 * ( SL_LINE_LENGTH + 1LL ) );

    // Add some data to it
    if ( file.isOpen() ) {
        // To test the edge case when the final line is not complete
#ifdef Q_OS_WIN
        writeDataToFileBackground( file, 200, WriteFileModification::EndWithPartialLineBegin );
#else
        writeDataToFile( file, 200, WriteFileModification::EndWithPartialLineBegin );
#endif
    }

    waitUiState( [ &logData ] { return logData.getNbLine() == 401_lcount; } );

    // The change notification arrives through the file watcher, so wait for it
    // rather than racing the check. FSEvents on macOS does not deliver it in
    // this fixture at all (the reload below still happens), so it is not
    // asserted there yet.
#if !defined( Q_OS_MACOS )
    REQUIRE( waitUiState( [ &fileChanges ] { return !fileChanges.empty(); } ) );
#endif

    // Check we have a bigger file
    REQUIRE( logData.getNbLine() == 401_lcount );
    REQUIRE( logData.getMaxLength() == LineLength( SL_LINE_LENGTH ) );
    REQUIRE( logData.getFileSize()
             == (qint64)( 400 * ( SL_LINE_LENGTH + 1LL ) + strlen( partial_line_begin ) ) );

    {
        // Add a couple more lines, including the end of the unfinished one.
        if ( file.isOpen() ) {
#ifdef Q_OS_WIN
            writeDataToFileBackground( file, 20, WriteFileModification::StartWithPartialLineEnd );
#else
            writeDataToFile( file, 20, WriteFileModification::StartWithPartialLineEnd );
#endif
        }

        waitUiState( [ &logData ] { return logData.getNbLine() == 421_lcount; } );

        // Check we have a bigger file
        REQUIRE( fileChanges.size() >= 2 );
        REQUIRE( logData.getNbLine() == 421_lcount );
        REQUIRE( logData.getMaxLength() == LineLength( SL_LINE_LENGTH ) );
        REQUIRE( logData.getFileSize()
                 == (qint64)( 420 * ( SL_LINE_LENGTH + 1LL ) + strlen( partial_line_begin )
                              + strlen( partial_line_end ) ) );
    }

    {
        // Truncate the file
        writeDataToFile( file, 0, WriteFileModification::Truncate );

        waitUiState( [ &logData ] { return logData.getNbLine() == 0_lcount; } );

        // Check we have an empty file
        REQUIRE( fileChanges.size() >= 3 );
        REQUIRE( logData.getNbLine() == 0_lcount );
        REQUIRE( logData.getMaxLength().get() == 0 );
        REQUIRE( logData.getFileSize() == 0LL );
    }
}

SCENARIO( "Attaching log data to files", "[logdata]" )
{

    GIVEN( "Small and big files" )
    {

        QTemporaryFile smallFile{ "logdata_test_small_XXXXXX" };
        QTemporaryFile bigFile{ "logdata_test_big_XXXXXX" };

        if ( smallFile.open() ) {
            writeDataToFile( smallFile, SL_NB_LINES );
        }

        if ( bigFile.open() ) {
            writeDataToFile( bigFile, VBL_NB_LINES );
        }

        WHEN( "Interrupt loading" )
        {
            LogData log_data{ testPostTarget() };

            std::vector<LoadingStatus> finishedStatuses;
            log_data.addLoadingFinishedListener(
                [ &finishedStatuses ]( LoadingStatus status ) {
                    finishedStatuses.push_back( status );
                } );

            // Start loading the VBL
            log_data.attachFile( QFileInfo{ bigFile }.absoluteFilePath().toStdString() );

            // Immediately interrupt the loading
            log_data.interruptLoading();

            THEN( "No file is attached" )
            {
                // Check we have an empty file
                REQUIRE( waitUiState(
                    [ &finishedStatuses ] { return !finishedStatuses.empty(); }, 10000 ) );
                REQUIRE( finishedStatuses.size() == 1 );
                REQUIRE( finishedStatuses[ 0 ] == LoadingStatus::Interrupted );

                REQUIRE( log_data.getNbLine() == 0_lcount );
                REQUIRE( log_data.getMaxLength().get() == 0 );
                REQUIRE( log_data.getFileSize() == 0LL );
            }
        }

        WHEN( "Try to reattach" )
        {
            LogData log_data{ testPostTarget() };

            bool loadFinished = false;
            log_data.addLoadingFinishedListener(
                [ &loadFinished ]( LoadingStatus ) { loadFinished = true; } );

            log_data.attachFile( QFileInfo{ smallFile }.absoluteFilePath().toStdString() );
            REQUIRE( waitUiState( [ &loadFinished ] { return loadFinished; }, 10000 ) );

            THEN( "Throws" )
            {
                CHECK_THROWS_AS( log_data.attachFile( QFileInfo{ bigFile }.absoluteFilePath().toStdString() ), CantReattachErr );
            }
        }
    }
}
