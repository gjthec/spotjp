# SpotJP: guia pro Claude

App de música pro celular. As músicas ficam numa pasta do PC, e o celular abre um app instalado na Tela de Início (PWA) que:

- busca no YouTube e baixa o áudio pra pasta do PC;
- toca na hora qualquer música do YouTube, sem baixar antes;
- mostra recomendadas: a aba "Pra você" e as "Relacionadas" no player;
- guarda as músicas no próprio celular e toca offline, até no modo avião.

O acesso de qualquer lugar é pelo **Tailscale Funnel**: um endereço https público, protegido por senha.

Fale com a pessoa em português, com uma linha explicando cada passo. Ela não precisa saber programar.

## Se pedirem pra instalar / configurar

Siga nesta ordem.

### 1. Pré-requisitos

Confira cada um. Se faltar pacote do sistema, **não use sudo por conta própria**: mostre o comando e peça pra pessoa rodar com `! comando` no prompt.

- **Node 18+**: `node -v`.
- **ffmpeg**: `ffmpeg -version`. Ele converte o áudio baixado.
  - Linux: `sudo apt install ffmpeg`
  - macOS: `brew install ffmpeg`
  - Windows: `winget install Gyan.FFmpeg`
- **yt-dlp atualizado e com o pacote de JavaScript**. Sem isso a busca do YouTube não funciona.
  - Linux/macOS: `python3 -m pip install -U --user "yt-dlp[default]"` (em Debian/Ubuntu recentes, acrescente `--break-system-packages`). Também dá com `brew install yt-dlp` no macOS ou `pipx install "yt-dlp[default]"`.
  - Windows: `winget install yt-dlp.yt-dlp`.
  - Confira com `yt-dlp --version`. A versão tem que ser recente: o YouTube muda sempre, e yt-dlp velho para de funcionar.
  - O yt-dlp precisa de um runtime de JavaScript pra passar pelos desafios do YouTube. Crie o arquivo de config do yt-dlp (`~/.config/yt-dlp/config` no Linux/macOS, `%APPDATA%\yt-dlp\config.txt` no Windows) com:
    ```
    --js-runtimes node:<caminho completo do node, de `which node` / `where node`>
    ```
  - Teste: `yt-dlp --flat-playlist -J "ytsearch3:tim maia"` tem que devolver JSON com 3 resultados. Se der 403 ou vier vazio, acrescente `--force-ipv4` nesse mesmo arquivo e teste de novo (alguns provedores têm o IPv6 bloqueado pelo YouTube).
- **Tailscale** instalado e logado: https://tailscale.com/download. A pessoa cria a conta, se ainda não tiver.

### 2. Instalar o SpotJP

Rode dentro da pasta deste projeto. O app já vem pronto em `public/musica/`, então `npm install` e `npm run build` só são necessários se alguém mexer em `src/`.

```
node server.js
```

Na primeira vez, ele cria `~/.config/spotjp/config.json` com uma **senha aleatória** e para de novo com Ctrl+C. Abra esse arquivo e ajuste com a pessoa:

| chave | o que é | padrão |
|---|---|---|
| `password` | senha do app no celular | aleatória |
| `name` | nome do app (Tela de Início e topo) | `SpotJP` |
| `musicDir` | pasta das músicas no PC | `~/Musicas-SpotJP` |
| `port` | porta local | `7780` |
| `ytdlp` / `ffmpeg` | caminho, se não estiverem no PATH | (procura sozinho) |

Nunca mude o `secret`. Se mudar, todo mundo precisa entrar de novo.

O nome e o ícone podem ser personalizados. Pra trocar o ícone, ponha `icon-180.png`, `icon-192.png` e `icon-512.png` (quadrados) em `~/.config/spotjp/`: eles valem no lugar dos que vêm no projeto.

### 3. Deixar rodando sozinho (sobe com o PC)

O servidor só escuta em `127.0.0.1`. Não mude isso: quem publica é o Tailscale.

**Linux (systemd do usuário)**: crie `~/.config/systemd/user/spotjp.service`:
```
[Unit]
Description=SpotJP
After=network-online.target

[Service]
WorkingDirectory=<pasta do projeto>
ExecStart=<caminho do node> <pasta do projeto>/server.js
Environment=PATH=<o PATH atual da pessoa, de echo $PATH>
Restart=always

[Install]
WantedBy=default.target
```
Depois rode `systemctl --user daemon-reload && systemctl --user enable --now spotjp`. Peça `! sudo loginctl enable-linger $USER` pra ele subir antes do login.

**macOS (launchd)**: crie `~/Library/LaunchAgents/com.spotjp.server.plist`:
- `ProgramArguments`: o caminho do node e o do `server.js`.
- `WorkingDirectory`: a pasta do projeto.
- `EnvironmentVariables`: um `PATH` com o Homebrew (`/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin`).
- `RunAtLoad` e `KeepAlive` como `true`.

Depois rode `launchctl load -w ~/Library/LaunchAgents/com.spotjp.server.plist`.

**Windows**: crie uma tarefa no Agendador de Tarefas, "ao fazer logon", rodando `node.exe <pasta>\server.js` com "Iniciar em" = pasta do projeto. Use `schtasks` ou mostre o passo a passo. Também serve o `pm2` com `pm2-windows-startup`, se a pessoa preferir.

Confira: `curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:7780/musica/api/list` tem que dar `401` (pedindo login = ok).

### 4. Publicar com o Tailscale Funnel

1. Rode `tailscale funnel --bg 7780`. No Windows o comando é `tailscale.exe`; no macOS com o app da loja, use o caminho do CLI dentro do app.
2. Na primeira vez, o Tailscale mostra um link pra liberar o HTTPS e o Funnel na conta. **Mostre o link** pra pessoa abrir, aprovar e rodar o comando de novo.
3. `tailscale funnel status` mostra o endereço: `https://<nome-do-pc>.<rede>.ts.net`. O app fica em **`https://<nome-do-pc>.<rede>.ts.net/musica/`**.
4. Teste de fora, com o 4G do celular, pra garantir que abre.

O `--bg` deixa o Funnel ligado mesmo depois de reiniciar o PC.

### 5. Entregar pra pessoa

- O endereço `https://…ts.net/musica/` e a senha (`password` do config).
- No **iPhone**: abrir no **Safari**, entrar com a senha, tocar em *Compartilhar → Adicionar à Tela de Início* e daí em diante abrir pelo ícone.
- No **Android**: abrir no Chrome, menu ⋮ → *Instalar app* (ou *Adicionar à tela inicial*).
- Uso:
  - Lupa: busca no YouTube.
  - Tocar numa música do YouTube toca na hora. A primeira leva uns 5 a 10 segundos, porque o PC baixa antes; as próximas da fila já vêm prontas.
  - ⬇ numa música: guarda na pasta do PC e no celular.
  - ⬇ do topo: baixa todas no celular.
  - ✓ verde: a música já está no celular. Tocar no ✓ tira só do celular.
  - "Pra você": recomendadas a partir das últimas músicas.
- Pra tocar offline, as músicas têm que estar **no celular** (✓). Com o PC desligado ou sem internet, só essas tocam.

## Problemas comuns

- **A busca não acha nada ou dá erro 403**: atualize o yt-dlp (`pip install -U "yt-dlp[default]"`) e confira o `--js-runtimes` e o `--force-ipv4` do passo 1.
- **A busca fica em "Buscando…" e depois dá erro**: em geral é uma VPN ligada no PC que puxa toda a internet pra ela (o IPv4 não sai). O servidor já tenta pelo IPv6 sozinho quando o IPv4 não chega no YouTube; se o PC não tiver IPv6, configure a VPN pra só levar o tráfego da rede dela (no NetworkManager: *Usar esta conexão apenas para recursos em sua rede*).
- **"Não deu pra tocar essa música"**: o mesmo caso da busca. Teste no PC com `yt-dlp -f ba "https://www.youtube.com/watch?v=<id>"`.
- **O download no PC falha na conversão**: falta o ffmpeg, ou ele não está no PATH do serviço. Ponha o caminho em `ffmpeg` no config.
- **No iPhone fica tela preta ou "não foi possível abrir"**: use o endereço do Funnel (`https://…ts.net/musica/`), não o `http://100.x`. Offline e instalação só funcionam com https. Se ainda falhar com o Tailscale do celular ligado, desligue o Tailscale do celular: o Funnel funciona sem ele.
- **Logs**:
  - Linux: `journalctl --user -u spotjp -n 50`.
  - macOS: adicione `StandardOutPath` e `StandardErrorPath` no plist.
  - Windows: rode `node server.js` na mão pra ver o erro.

## Como o código é organizado

- `server.js`: servidor HTTP em Node puro, sem dependências. Rotas:
  - `/musica/`: o app. `{{NOME}}` do `index.html` e do manifest é trocado pelo `name` do config.
  - `/musica/api/*`: login, list, file, search, get, related, recs, stream, prefetch, kept.
  - Login com cookie assinado (HMAC), que vale 1 ano e se renova sozinho. Cinco senhas erradas bloqueiam por um tempo que vai aumentando.
- "Tocar sem baixar" (`/stream`): o yt-dlp baixa pra `~/.config/spotjp/cache/`, que se limpa sozinho acima de ~400 MB, e o servidor manda com Range. O link direto do YouTube não serve, porque só vale pro IP do PC.
- Recomendadas: o "Mix" do YouTube da música (`watch?v=ID&list=RDID`), com cache de 30 min.
- `src/musica.js` + `src/musica.css`: o app (JS puro, helper `h()` pra montar a tela). `src/musica-sw.js`: o service worker, que guarda só o app pra abrir offline. `npm run build` (esbuild) gera `public/musica/`.
- O que o celular baixa fica no IndexedDB do aparelho: store `songs` com os dados e store `data` com áudio e capa em ArrayBuffer, porque o WebKit recusa Blob em aba privada. O PC guarda a lista do que o celular baixou (`~/.config/spotjp/celular.json`), e o app mostra "Restaurar" se o iPhone apagar.

## Regras

- **Nunca apague o que está no celular.** No `onupgradeneeded` só crie o que falta e converta sem perder nada. Nunca use `deleteObjectStore` nem `clear`. Também não peça pra apagar o app da Tela de Início: o iOS apaga as músicas junto.
- O servidor escuta só em `127.0.0.1`, e o Funnel só aponta pra essa porta. Não publique outras portas nem outras pastas do PC.
- A senha fica só no `~/.config/spotjp/config.json`. Nunca coloque senha, endereço ou caminho pessoal no código.
- Depois de mexer em `src/`, rode `npm install` (uma vez) e `npm run build`. Depois de mexer no `server.js`, reinicie o serviço.
- Aviso honesto pra pessoa: baixar do YouTube vai contra os termos de uso dele. É pra uso pessoal.
