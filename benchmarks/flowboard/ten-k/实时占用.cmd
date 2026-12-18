@echo off
setlocal
pushd "%~dp0"
if not exist build\materials.html (
  node build-materials.mjs
  if errorlevel 1 goto failed
)
node memory-host.mjs
if errorlevel 1 goto failed
popd
exit /b 0
:failed
echo Could not launch the local memory monitor. Check Node.js, Edge and the project dependencies.
pause
popd
exit /b 1
