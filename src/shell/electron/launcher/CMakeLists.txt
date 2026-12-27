# Root executable of the portable package. It starts the Electron runtime from
# runtime/ and points it at the userdata/ directory next to the package root.
# The launcher is deliberately independent of Qt and of the rest of the tree so
# the server-only Windows packaging job can build it.
if(NOT WIN32)
  return()
endif()

if(MSVC)
  # The launcher sits next to the user's data and must start on machines without
  # the Visual C++ redistributable. The project-wide configuration flags select
  # the dynamic CRT (/MD), so drop that flag for this target and link statically.
  foreach(_config DEBUG RELEASE RELWITHDEBINFO MINSIZEREL)
    if(CMAKE_CXX_FLAGS_${_config})
      string(REGEX REPLACE "(^| )/(MD|MDd)( |$)" "\\1" CMAKE_CXX_FLAGS_${_config}
                           "${CMAKE_CXX_FLAGS_${_config}}"
      )
    endif()
  endforeach()
endif()

add_executable(klogg_launcher WIN32 launcher.cpp)
target_link_libraries(klogg_launcher PRIVATE project_options project_warnings)
if(MSVC)
  # The launcher's error messages also follow the OS UI language and include Chinese.
  target_compile_options(
    klogg_launcher PRIVATE /utf-8 $<$<CONFIG:Debug>:/MTd>
    $<$<NOT:$<CONFIG:Debug>>:/MT>
  )
endif()

# The launcher is the executable users see, so it carries the product icon and
# version information. The Qt executable uses the same generated resource.
target_sources(klogg_launcher PRIVATE ${ProductVersionResourceFiles})

if(TARGET ci_build)
  add_dependencies(ci_build klogg_launcher)
endif()
