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

// Temporary standalone host of the zero-Qt HTTP server. The product's CLI
// (klogg_cli) will absorb this entry point as a `serve` subcommand; the server
// core itself is already independent of this file.

#include <atomic>
#include <chrono>
#include <csignal>
#include <cstddef>
#include <cstdlib>
#include <filesystem>
#include <iostream>
#include <string>
#include <system_error>
#include <thread>
#include <vector>

#include "klogg/server/server.h"
#include "klogg/server/temp_root.h"

#include "klogg_version.h"
#include "paths.h"
#include "settings.h"
#include "userdata.h"

namespace {

std::atomic<bool> stopRequested{ false };

void onSignal( int )
{
    stopRequested = true;
}

std::string pathToUtf8( const std::filesystem::path& path )
{
    const auto text = path.generic_u8string();
    return std::string( reinterpret_cast<const char*>( text.data() ), text.size() );
}

void printUsage()
{
    std::cout << "Usage: klogg_server [options]\n"
              << "\n"
              << "  --port <n>          listen port (0 = ephemeral, default 8080)\n"
              << "  --listen <addr>     listen address (default 127.0.0.1)\n"
              << "  --token <token>     bearer token for /api (or KLOGG_SERVER_TOKEN)\n"
              << "  --root <dir>        only allow opening files under this directory\n"
              << "  --temp-dir <dir>    directory for temporary files (default: user config\n"
              << "                      files/temp_directory, then the system temp folder)\n"
              << "  --user-data <dir>   directory for config.toml and session.toml (default:\n"
              << "                      the server's portable or per-user config location)\n"
              << "  --web-root <dir>    serve the built web UI from this directory\n"
              << "  --cors              allow any CORS origin (development)\n"
              << "  --max-body <bytes>  request body limit (default 1048576)\n"
              << "  --version           print the version and exit\n"
              << "  -h, --help          this help\n"
              << "\n"
              << "A non-loopback --listen address requires --token.\n"
              << "\n"
              << "Temporary files (URL downloads, clipboard snapshots) go to --temp-dir\n"
              << "when set, otherwise to files/temp_directory from the user config,\n"
              << "otherwise to the system temp folder. With --root they stay under\n"
              << "--root instead, because file.open only accepts paths inside it.\n";
}

bool parsePort( const std::string& text, int& port )
{
    try {
        std::size_t consumed = 0;
        const auto value = std::stoi( text, &consumed );
        if ( consumed != text.size() || value < 0 || value > 65535 ) {
            return false;
        }
        port = value;
        return true;
    } catch ( const std::exception& ) {
        return false;
    }
}

bool parseSize( const std::string& text, std::size_t& value )
{
    try {
        std::size_t consumed = 0;
        const auto parsed = std::stoull( text, &consumed );
        if ( consumed != text.size() || parsed == 0 ) {
            return false;
        }
        value = static_cast<std::size_t>( parsed );
        return true;
    } catch ( const std::exception& ) {
        return false;
    }
}

std::string takeValue( std::size_t& index, const std::vector<std::string>& arguments,
                       const std::string& option )
{
    if ( index + 1 >= arguments.size() ) {
        std::cerr << option << " requires a value\n";
        std::exit( 2 );
    }
    return arguments[ ++index ];
}

} // namespace

int main( int argc, char* argv[] )
{
    // main() receives argv in the ANSI code page on Windows; re-read it as
    // UTF-8 so a non-ASCII --user-data or --temp-dir path arrives intact.
    const auto arguments = platform::paths::utf8Arguments( argc, argv );

    klogg::server::ServerOptions options;
    std::string tempDirArgument;
    std::string userDataArgument;

    if ( const auto* token = std::getenv( "KLOGG_SERVER_TOKEN" ); token != nullptr ) {
        options.token = token;
    }

    for ( std::size_t i = 1; i < arguments.size(); ++i ) {
        const std::string argument = arguments[ i ];
        if ( argument == "-h" || argument == "--help" ) {
            printUsage();
            return 0;
        }
        if ( argument == "--version" ) {
            std::cout << "klogg_server " << kloggAppVersion() << "\n";
            return 0;
        }
        if ( argument == "--port" ) {
            const auto value = takeValue( i, arguments, argument );
            if ( !parsePort( value, options.port ) ) {
                std::cerr << "invalid port: " << value << "\n";
                return 2;
            }
            continue;
        }
        if ( argument.rfind( "--port=", 0 ) == 0 ) {
            const auto value = argument.substr( 7 );
            if ( !parsePort( value, options.port ) ) {
                std::cerr << "invalid port: " << value << "\n";
                return 2;
            }
            continue;
        }
        if ( argument == "--listen" ) {
            options.listenAddress = takeValue( i, arguments, argument );
            continue;
        }
        if ( argument.rfind( "--listen=", 0 ) == 0 ) {
            options.listenAddress = argument.substr( 9 );
            continue;
        }
        if ( argument == "--token" ) {
            options.token = takeValue( i, arguments, argument );
            continue;
        }
        if ( argument.rfind( "--token=", 0 ) == 0 ) {
            options.token = argument.substr( 8 );
            continue;
        }
        if ( argument == "--temp-dir" ) {
            tempDirArgument = takeValue( i, arguments, argument );
            continue;
        }
        if ( argument.rfind( "--temp-dir=", 0 ) == 0 ) {
            tempDirArgument = argument.substr( 11 );
            continue;
        }
        if ( argument == "--user-data" ) {
            userDataArgument = takeValue( i, arguments, argument );
            continue;
        }
        if ( argument.rfind( "--user-data=", 0 ) == 0 ) {
            userDataArgument = argument.substr( 12 );
            continue;
        }
        if ( argument == "--root" ) {
            options.root = platform::paths::pathFromUtf8( takeValue( i, arguments, argument ) );
            continue;
        }
        if ( argument.rfind( "--root=", 0 ) == 0 ) {
            options.root = platform::paths::pathFromUtf8( argument.substr( 7 ) );
            continue;
        }
        if ( argument == "--web-root" ) {
            options.webRoot
                = platform::paths::pathFromUtf8( takeValue( i, arguments, argument ) );
            continue;
        }
        if ( argument.rfind( "--web-root=", 0 ) == 0 ) {
            options.webRoot = platform::paths::pathFromUtf8( argument.substr( 11 ) );
            continue;
        }
        if ( argument == "--cors" ) {
            options.allowAnyOrigin = true;
            continue;
        }
        if ( argument == "--max-body" ) {
            const auto value = takeValue( i, arguments, argument );
            if ( !parseSize( value, options.maxBodyBytes ) ) {
                std::cerr << "invalid max body size: " << value << "\n";
                return 2;
            }
            continue;
        }
        if ( argument.rfind( "--max-body=", 0 ) == 0 ) {
            const auto value = argument.substr( 11 );
            if ( !parseSize( value, options.maxBodyBytes ) ) {
                std::cerr << "invalid max body size: " << value << "\n";
                return 2;
            }
            continue;
        }

        std::cerr << "unknown argument: " << argument << "\n";
        printUsage();
        return 2;
    }

    std::signal( SIGINT, onSignal );
#ifdef SIGTERM
    std::signal( SIGTERM, onSignal );
#endif

    if ( userDataArgument.empty() ) {
        platform::userdata::initialize( false );
    }
    else {
        const auto userDataDirectory = platform::paths::pathFromUtf8( userDataArgument );
        // Upgrades from the previous Electron package kept these documents in
        // the per-user config directory. Import them once into the new location.
        platform::userdata::adoptLegacyDirectory( platform::paths::configurationDir( false ),
                                                  userDataDirectory );
        platform::userdata::initializeAt( userDataDirectory );
    }

    std::error_code tempError;
    const auto systemTempDir = std::filesystem::temp_directory_path( tempError );
    if ( tempError ) {
        std::cerr << "cannot resolve the system temporary directory: " << tempError.message()
                  << "\n";
        return 1;
    }

    const auto tempRoot = klogg::server::resolveServerTempRoot(
        tempDirArgument, platform::userdata::config().getString( "files/temp_directory" ),
        pathToUtf8( systemTempDir ) );
    options.tempDir = platform::paths::pathFromUtf8( tempRoot );

    auto session = klogg::api::Session::create();
    if ( !session ) {
        std::cerr << "cannot create session: " << session.error().message << "\n";
        return 1;
    }

    auto server = klogg::server::Server::create( **session, options );
    if ( !server ) {
        std::cerr << "cannot create server: " << server.error().message << "\n";
        return 1;
    }

    const auto started = ( *server )->start();
    if ( !started ) {
        std::cerr << "cannot start server: " << started.error().message << "\n";
        return 1;
    }

    std::cout << "klogg_server " << kloggAppVersion() << " listening on " << ( *server )->url()
              << std::endl;
    if ( options.root.empty() ) {
        std::cout << "temporary files in " << tempRoot << std::endl;
    }
    else {
        std::cout << "temporary files in " << pathToUtf8( options.root ) << " (--root)"
                  << std::endl;
    }
    if ( !options.token.empty() ) {
        std::cout << "bearer token required for /api" << std::endl;
    }

    while ( !stopRequested ) {
        std::this_thread::sleep_for( std::chrono::milliseconds( 200 ) );
    }

    ( *server )->stop();
    return 0;
}
