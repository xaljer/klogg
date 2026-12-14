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

#pragma once

#include <algorithm>
#include <cctype>
#include <cstddef>
#include <string>

namespace klogg::server {

// Request checks shared by the HTTP transport and its tests. They defend the
// loopback deployment against pages the user merely visited: a browser always
// sends its own Host and Origin, a cross-site POST that skips the preflight has
// to drop to a "simple" content type, and neither can be forged from script.

inline std::string asciiLower( std::string value )
{
    std::transform( value.begin(), value.end(), value.begin(), []( unsigned char character ) {
        return static_cast<char>( std::tolower( character ) );
    } );
    return value;
}

// Whether `origin` may drive the API. Empty (no Origin header: curl, native
// clients) and loopback origins are accepted; --cors opens it up for
// development. Reflecting an arbitrary origin is never allowed.
inline bool isAllowedOrigin( const std::string& origin, bool anyOrigin )
{
    if ( origin.empty() ) {
        return false;
    }
    if ( anyOrigin ) {
        return true;
    }
    const auto lowered = asciiLower( origin );
    const auto isLocal
        = [ & ]( const std::string& prefix ) { return lowered.rfind( prefix, 0 ) == 0; };
    return isLocal( "http://localhost:" ) || isLocal( "http://127.0.0.1:" )
           || isLocal( "http://[::1]:" ) || isLocal( "https://localhost:" )
           || isLocal( "https://127.0.0.1:" ) || isLocal( "https://[::1]:" )
           || lowered == "http://localhost" || lowered == "http://127.0.0.1"
           || lowered == "http://[::1]";
}

// A loopback-bound server must only answer a Host that names the loopback
// endpoint: DNS rebinding reaches 127.0.0.1 with the attacker's own host name.
inline bool isLoopbackHost( const std::string& hostHeader, int boundPort )
{
    if ( hostHeader.empty() ) {
        return false;
    }

    std::string host = hostHeader;
    std::string port;
    if ( host.front() == '[' ) {
        const auto close = host.find( ']' );
        if ( close == std::string::npos ) {
            return false;
        }
        if ( close + 1 < host.size() ) {
            if ( host[ close + 1 ] != ':' ) {
                return false;
            }
            port = host.substr( close + 2 );
        }
        host = host.substr( 0, close + 1 );
    }
    else {
        const auto colon = host.rfind( ':' );
        if ( colon != std::string::npos && host.find( ':' ) == colon ) {
            port = host.substr( colon + 1 );
            host = host.substr( 0, colon );
        }
    }

    const auto lowered = asciiLower( host );
    const bool loopbackName = lowered == "127.0.0.1" || lowered == "localhost"
                              || lowered == "[::1]" || lowered == "::1";
    if ( !loopbackName ) {
        return false;
    }
    if ( port.empty() ) {
        return true;
    }
    return port == std::to_string( boundPort );
}

// JSON is the only body format the RPC accepts. A cross-site "simple" request
// can only send text/plain, application/x-www-form-urlencoded or
// multipart/form-data without a preflight, so this is the CSRF gate.
inline bool isJsonContentType( const std::string& contentType )
{
    if ( contentType.empty() ) {
        return false;
    }
    const auto lowered = asciiLower( contentType );
    return lowered.rfind( "application/json", 0 ) == 0;
}

} // namespace klogg::server
