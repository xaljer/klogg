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

#include <string>

#include "tempdir.h"

namespace klogg::server {

// Picks the server temp root: an explicit CLI value wins, otherwise the shell's
// files/temp_directory setting, otherwise the system temp folder. Resolution
// goes through klogg::resolveTempRoot so the HTTP host shares the Qt shell's
// <base>/klogg_temp layout and its unwritable-folder fallback. A non-empty CLI
// value that turns out unusable therefore falls back to the system temp folder,
// not to the config value.
// All arguments and the result are UTF-8.
inline std::string resolveServerTempRoot( const std::string& cliValue,
                                          const std::string& configValue,
                                          const std::string& systemTempDir )
{
    return resolveTempRoot( cliValue.empty() ? configValue : cliValue, systemTempDir );
}

} // namespace klogg::server
