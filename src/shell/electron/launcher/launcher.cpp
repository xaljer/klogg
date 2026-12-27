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

// Entry point of the portable package. The Electron runtime lives in runtime/
// so that it can be replaced as a whole without touching userdata/.

#include <windows.h>

#include <shellapi.h>

#include <string>
#include <string_view>

namespace {

constexpr wchar_t RuntimeDirectory[] = L"runtime";
constexpr wchar_t RuntimeExecutable[] = L"klogg-desktop.exe";
constexpr wchar_t UserDataDirectory[] = L"userdata";
constexpr wchar_t UserDataEnvironment[] = L"KLOGG_DESKTOP_USER_DATA";

std::wstring executablePath()
{
    std::wstring buffer( MAX_PATH, L'\0' );
    for ( ;; ) {
        const auto length
            = GetModuleFileNameW( nullptr, buffer.data(), static_cast<DWORD>( buffer.size() ) );
        if ( length == 0 ) {
            return {};
        }
        if ( length < buffer.size() ) {
            buffer.resize( length );
            return buffer;
        }
        if ( buffer.size() >= 32768 ) {
            return {};
        }
        buffer.resize( buffer.size() * 2 );
    }
}

std::wstring parentDirectory( const std::wstring& path )
{
    const auto separator = path.find_last_of( L"\\/" );
    if ( separator == std::wstring::npos ) {
        return {};
    }
    return path.substr( 0, separator );
}

std::wstring joinPath( const std::wstring& base, const wchar_t* leaf )
{
    std::wstring result = base;
    if ( !result.empty() && result.back() != L'\\' && result.back() != L'/' ) {
        result.push_back( L'\\' );
    }
    result += leaf;
    return result;
}

bool environmentValuePresent( const wchar_t* name )
{
    const auto required = GetEnvironmentVariableW( name, nullptr, 0 );
    if ( required <= 1 ) {
        return false;
    }
    std::wstring value( required, L'\0' );
    const auto length = GetEnvironmentVariableW( name, value.data(), required );
    if ( length == 0 || length >= required ) {
        return false;
    }
    value.resize( length );
    return value.find_first_not_of( L" \t\r\n" ) != std::wstring::npos;
}

bool fileExists( const std::wstring& path )
{
    const auto attributes = GetFileAttributesW( path.c_str() );
    return attributes != INVALID_FILE_ATTRIBUTES
           && ( attributes & FILE_ATTRIBUTE_DIRECTORY ) == 0;
}

// Quotes an argument using the CommandLineToArgvW / MSVC CRT rules.
std::wstring quoteArgument( const std::wstring& argument )
{
    if ( !argument.empty() && argument.find_first_of( L" \t\n\v\"" ) == std::wstring::npos ) {
        return argument;
    }

    std::wstring quoted( 1, L'"' );
    for ( auto it = argument.begin();; ++it ) {
        std::size_t backslashes = 0;
        while ( it != argument.end() && *it == L'\\' ) {
            ++it;
            ++backslashes;
        }
        if ( it == argument.end() ) {
            quoted.append( backslashes * 2, L'\\' );
            break;
        }
        if ( *it == L'"' ) {
            quoted.append( backslashes * 2 + 1, L'\\' );
            quoted.push_back( L'"' );
        }
        else {
            quoted.append( backslashes, L'\\' );
            quoted.push_back( *it );
        }
    }
    quoted.push_back( L'"' );
    return quoted;
}

std::wstring childCommandLine( const std::wstring& executable,
                               wchar_t* const* arguments, int argumentCount )
{
    std::wstring commandLine = quoteArgument( executable );
    for ( int i = 1; i < argumentCount; ++i ) {
        commandLine.push_back( L' ' );
        commandLine += quoteArgument( arguments[ i ] );
    }
    return commandLine;
}

bool isChineseUi()
{
    return PRIMARYLANGID( GetUserDefaultUILanguage() ) == LANG_CHINESE;
}

void showError( const std::wstring& message )
{
    MessageBoxW( nullptr, message.c_str(), L"klogg", MB_OK | MB_ICONERROR | MB_SETFOREGROUND );
}

} // namespace

int WINAPI WinMain( HINSTANCE, HINSTANCE, LPSTR, int )
{
    const auto selfPath = executablePath();
    const auto root = parentDirectory( selfPath );
    if ( root.empty() ) {
        showError( L"Cannot determine the klogg installation directory." );
        return 1;
    }

    const auto runtimeDirectory = joinPath( root, RuntimeDirectory );
    const auto runtimeExecutable = joinPath( runtimeDirectory, RuntimeExecutable );
    if ( !fileExists( runtimeExecutable ) ) {
        showError( isChineseUi()
                       ? L"无法启动 klogg：找不到 " + runtimeExecutable
                             + L"。请完整解压发布包，不要只复制 klogg.exe。"
                       : L"Cannot start klogg: " + runtimeExecutable
                             + L" was not found. Extract the complete package, not only "
                               L"klogg.exe." );
        return 1;
    }

    const auto userDataDirectory = joinPath( root, UserDataDirectory );
    CreateDirectoryW( userDataDirectory.c_str(), nullptr );

    if ( !environmentValuePresent( UserDataEnvironment )
         && !SetEnvironmentVariableW( UserDataEnvironment, userDataDirectory.c_str() ) ) {
        showError( isChineseUi()
                       ? L"无法启动 klogg：无法设置用户数据目录。"
                       : L"Cannot start klogg: cannot configure the user data directory." );
        return 1;
    }

    int argumentCount = 0;
    wchar_t** arguments = CommandLineToArgvW( GetCommandLineW(), &argumentCount );
    if ( arguments == nullptr ) {
        showError( L"Cannot start klogg: cannot read the command line." );
        return 1;
    }
    std::wstring commandLine = childCommandLine( runtimeExecutable, arguments, argumentCount );
    LocalFree( arguments );

    STARTUPINFOW startupInfo{};
    startupInfo.cb = sizeof( startupInfo );
    PROCESS_INFORMATION processInfo{};
    if ( !CreateProcessW( runtimeExecutable.c_str(), commandLine.data(), nullptr, nullptr, FALSE, 0,
                          nullptr, nullptr, &startupInfo, &processInfo ) ) {
        const auto errorCode = GetLastError();
        showError( isChineseUi()
                       ? L"无法启动 klogg：启动 " + runtimeExecutable + L" 失败（错误码 "
                             + std::to_wstring( errorCode ) + L"）。"
                       : L"Cannot start klogg: failed to launch " + runtimeExecutable
                             + L" (error " + std::to_wstring( errorCode ) + L")." );
        return 1;
    }

    CloseHandle( processInfo.hThread );
    WaitForSingleObject( processInfo.hProcess, INFINITE );
    DWORD exitCode = 1;
    GetExitCodeProcess( processInfo.hProcess, &exitCode );
    CloseHandle( processInfo.hProcess );
    return static_cast<int>( exitCode );
}
