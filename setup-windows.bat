@echo off
setlocal
cd /d "%~dp0"
title Configuracao - Divulgador de Ofertas DJ

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js nao encontrado.
  echo Instale Node.js 22 LTS em https://nodejs.org/ e execute este arquivo novamente.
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
  copy ".env.example" ".env" >nul
  echo Arquivo .env criado a partir do modelo.
) else (
  echo O arquivo .env ja existe; ele sera preservado.
)

if not exist "data" mkdir "data"
notepad ".env"

echo.
echo Configuracao aberta no Bloco de Notas.
echo Preencha pelo menos WEB_PASSWORD antes de iniciar.
echo Consulte README.md para configurar a conta do Mercado Livre.
pause
