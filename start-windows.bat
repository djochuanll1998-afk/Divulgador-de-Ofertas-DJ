@echo off
setlocal
cd /d "%~dp0"
title Divulgador de Ofertas DJ

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js nao encontrado. Instale Node.js 22 LTS: https://nodejs.org/
  pause
  exit /b 1
)

for /f "tokens=1" %%v in ('node -p "process.versions.node.split('.')[0]"') do set NODE_MAJOR=%%v
if "%NODE_MAJOR%" LSS "20" (
  echo Node.js 20 ou superior e necessario. Recomendado: Node.js 22 LTS.
  pause
  exit /b 1
)

if not exist ".env" (
  echo Arquivo .env nao encontrado.
  echo Execute setup-windows.bat primeiro e configure WEB_PASSWORD.
  pause
  exit /b 1
)

findstr /r /c:"^WEB_PASSWORD=........" ".env" >nul
if errorlevel 1 (
  echo WEB_PASSWORD nao configurada ou menor que 8 caracteres.
  echo Edite o arquivo .env e defina uma senha exclusiva com pelo menos 8 caracteres.
  notepad ".env"
  pause
  exit /b 1
)

if not exist "node_modules" (
  echo Instalando dependencias...
  call npm ci
  if errorlevel 1 goto failed
)

if not exist "data" mkdir "data"

echo Compilando aplicacao...
call npm run build
if errorlevel 1 goto failed

echo.
echo Painel iniciando em http://localhost:3000
echo Mantenha esta janela aberta enquanto utilizar o divulgador.
start "" cmd /c "ping 127.0.0.1 -n 6 >nul & start http://localhost:3000"
call npm start
goto end

:failed
echo.
echo Ocorreu um erro durante a instalacao ou compilacao.
echo Confira as mensagens acima e o README.md.
pause

:end
endlocal
