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

#include "userdata.h"

#include <memory>
#include <mutex>
#include <system_error>
#include <utility>

#include "paths.h"
#include "platform_log.h"
#include "settings.h"

namespace platform::userdata {
namespace {

// Interim names written by earlier builds; adopted once at initialize().
constexpr const char InterimConfigFile[] = "klogg.toml";
constexpr const char InterimSessionFile[] = "klogg_session.toml";

struct Registry {
    bool forcePortable = false;
    bool initialized = false;
    std::filesystem::path explicitDirectory;
    std::filesystem::path directory;
    std::unique_ptr<Settings> config;
    std::unique_ptr<Settings> session;
};

// One lazily built registry per process, so the documents reach every caller as
// the same object.
Registry& registry()
{
    static Registry instance;
    return instance;
}

std::mutex& registryMutex()
{
    static std::mutex mutex;
    return mutex;
}

void loadStore( Settings& store )
{
    if ( !store.load() ) {
        LOG_ERROR << "Failed to load " << store.path().string()
                  << " - keeping the existing file unchanged";
    }
}

void adoptInterimNames( const std::filesystem::path& dir )
{
    adoptLegacyName( dir, InterimConfigFile, fileName( Kind::Config ) );
    adoptLegacyName( dir, InterimSessionFile, fileName( Kind::Session ) );
}

void build( Registry& instance )
{
    auto directory = instance.explicitDirectory.empty()
                         ? paths::configurationDir( instance.forcePortable )
                         : instance.explicitDirectory;

    std::error_code error;
    std::filesystem::create_directories( directory, error );

    instance.directory = std::move( directory );
    adoptInterimNames( instance.directory );

    instance.config = std::make_unique<Settings>(
        instance.directory / fileName( Kind::Config ) );
    instance.session = std::make_unique<Settings>(
        instance.directory / fileName( Kind::Session ) );

    loadStore( *instance.config );
    loadStore( *instance.session );
}

} // namespace

const char* fileName( Kind kind )
{
    switch ( kind ) {
    case Kind::Config:
        return "config.toml";
    case Kind::Session:
        return "session.toml";
    }
    return "config.toml";
}

bool adoptLegacyName( const std::filesystem::path& directory, const std::string& from,
                      const std::string& to )
{
    std::error_code error;
    const auto fromPath = directory / from;
    const auto toPath = directory / to;
    if ( std::filesystem::exists( toPath, error ) ) {
        return false;
    }
    if ( !std::filesystem::exists( fromPath, error ) ) {
        return false;
    }
    std::error_code renameError;
    std::filesystem::rename( fromPath, toPath, renameError );
    if ( renameError ) {
        LOG_WARNING << "Failed to adopt " << fromPath.string() << ": " << renameError.message();
        return false;
    }
    LOG_INFO << "Adopted legacy document " << fromPath.string() << " -> " << toPath.string();
    return true;
}

void initialize( bool forcePortable )
{
    auto& instance = registry();
    std::lock_guard lock( registryMutex() );

    if ( instance.initialized ) {
        if ( instance.forcePortable != forcePortable
             || !instance.explicitDirectory.empty() ) {
            LOG_WARNING << "User-data location policy changed after the documents were created; "
                        << "keeping " << instance.directory.string();
        }
        return;
    }

    instance.forcePortable = forcePortable;
    instance.initialized = true;
    build( instance );
}

void initializeAt( const std::filesystem::path& directory )
{
    auto& instance = registry();
    std::lock_guard lock( registryMutex() );

    std::error_code error;
    auto absoluteDirectory = std::filesystem::absolute( directory, error );
    if ( error ) {
        absoluteDirectory = directory;
    }

    if ( instance.initialized ) {
        if ( instance.explicitDirectory != absoluteDirectory ) {
            LOG_WARNING << "User-data location policy changed after the documents were created; "
                        << "keeping " << instance.directory.string();
        }
        return;
    }

    instance.explicitDirectory = std::move( absoluteDirectory );
    instance.initialized = true;
    build( instance );
}

bool adoptLegacyDirectory( const std::filesystem::path& from, const std::filesystem::path& to )
{
    if ( from.empty() || to.empty() ) {
        return false;
    }

    std::error_code error;
    if ( std::filesystem::equivalent( from, to, error ) ) {
        return false;
    }

    // Only a target without any config/session document is a first run; after
    // that the target owns its documents even when the user removes one.
    for ( const auto* name :
          { fileName( Kind::Config ), fileName( Kind::Session ), InterimConfigFile,
            InterimSessionFile } ) {
        if ( std::filesystem::exists( to / name, error ) ) {
            return false;
        }
    }

    if ( !std::filesystem::is_directory( from, error ) ) {
        return false;
    }

    std::filesystem::create_directories( to, error );
    if ( error ) {
        LOG_WARNING << "Failed to create user-data directory " << to.string() << ": "
                    << error.message();
        return false;
    }

    bool copied = false;
    for ( const auto* name :
          { fileName( Kind::Config ), fileName( Kind::Session ), InterimConfigFile,
            InterimSessionFile } ) {
        const auto source = from / name;
        if ( !std::filesystem::is_regular_file( source, error ) ) {
            continue;
        }
        std::error_code copyError;
        std::filesystem::copy_file( source, to / name, std::filesystem::copy_options::none,
                                    copyError );
        if ( copyError ) {
            LOG_WARNING << "Failed to copy legacy user data " << source.string() << ": "
                        << copyError.message();
            continue;
        }
        copied = true;
    }

    if ( copied ) {
        LOG_INFO << "Copied legacy user data from " << from.string() << " to " << to.string();
    }
    return copied;
}

Settings& store( Kind kind )
{
    auto& instance = registry();
    std::lock_guard lock( registryMutex() );

    if ( !instance.initialized ) {
        instance.initialized = true;
        build( instance );
    }
    return kind == Kind::Config ? *instance.config : *instance.session;
}

const std::filesystem::path& directory()
{
    auto& instance = registry();
    std::lock_guard lock( registryMutex() );

    if ( !instance.initialized ) {
        instance.initialized = true;
        build( instance );
    }
    return instance.directory;
}

} // namespace platform::userdata
