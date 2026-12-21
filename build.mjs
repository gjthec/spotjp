// Gera public/musica/ (app.js, app.css, index.html, sw.js) a partir de src/. Rode: npm run build
import { build } from 'esbuild';
import fs from 'node:fs';
const v = Date.now().toString(36); // versão: troca a cada build, o celular pega o app novo sozinho
await build({ entryPoints: { app: 'src/musica.js' }, bundle: true, minify: true, format: 'esm', target: ['safari15', 'chrome100'], outdir: 'public/musica', loader: { '.css': 'css' }, logLevel: 'info' });
fs.writeFileSync('public/musica/index.html', `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">
<meta name="apple-mobile-web-app-title" content="{{NOME}}">
<meta name="theme-color" content="#0b0c0f">
<link rel="manifest" href="/musica/manifest.webmanifest">
<link rel="apple-touch-icon" href="/musica/icon-180.png?v=${v}">
<link rel="icon" href="/musica/icon-192.png?v=${v}">
<link rel="stylesheet" href="/musica/app.css?v=${v}">
<title>{{NOME}}</title>
<script>
// se o app não subir, mostra o motivo na tela (no iPhone não tem console)
(function(){var n=0;function show(m){if(n++>5)return;var b=document.body;if(!b)return;var d=document.createElement('pre');d.style.cssText='position:fixed;left:8px;right:8px;bottom:8px;z-index:99;white-space:pre-wrap;font:12px monospace;color:#ff6b6b;background:#1a1d24;padding:10px;border-radius:10px';d.textContent=m;b.appendChild(d);}
addEventListener('error',function(e){var t=e.target;show(t&&t.src?'Não carregou: '+t.src:'Erro: '+e.message+' ('+(e.filename||'').split('/').pop()+':'+e.lineno+')');},true);
addEventListener('unhandledrejection',function(e){show('Erro: '+(e.reason&&e.reason.message||e.reason));});
setTimeout(function(){if(!window.__rzm)show('O app não iniciou em 8 s. '+navigator.userAgent);},8000);})();
</script>
</head>
<body><div id="app"><p style="color:#8a909c;text-align:center;margin-top:40vh;font-family:sans-serif">Carregando…</p></div><script type="module" src="/musica/app.js?v=${v}"></script></body>
</html>
`);
{
  const files = ['/musica/', `/musica/app.js?v=${v}`, `/musica/app.css?v=${v}`, '/musica/manifest.webmanifest', `/musica/icon-180.png?v=${v}`, `/musica/icon-192.png?v=${v}`, '/musica/icon-192.png?v=2', '/musica/icon-512.png?v=2'];
  fs.writeFileSync('public/musica/sw.js', fs.readFileSync('src/musica-sw.js', 'utf8').replace("'__V__'", JSON.stringify(v)).replace('__FILES__;', JSON.stringify(files) + ';'));
}