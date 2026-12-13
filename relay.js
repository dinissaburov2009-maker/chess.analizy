const http = require('http');

const PORT = 8765;
const clients = new Set();
const ts = () => new Date().toLocaleTimeString('ru-RU');
let lastMsg = '';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Private-Network': 'true',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Cross-Origin-Resource-Policy': 'cross-origin',
};

const server = http.createServer((req, res) => {
  if (req.method === 'OPTIONS') {
    res.writeHead(204, cors);
    return res.end();
  }

  if (req.method === 'GET' && req.url.startsWith('/sse')) {
    req.socket.setTimeout(0);
    req.socket.setKeepAlive(true, 10000);
    req.socket.setNoDelay(true);
    res.writeHead(200, {
      ...cors,
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      'Connection': 'keep-alive',
    });
    res.write('retry: 1000\n\n: ok\n\n');
    if (lastMsg) res.write('data: ' + lastMsg + '\n\n');
    clients.add(res);
    console.log(ts(), '[+] Подключился браузер (клиентов: ' + clients.size + ')');
    res.on('close', () => { // у SSE надёжнее слушать res, а не req
      clients.delete(res);
      console.log(ts(), '[-] Браузер отключился (клиентов: ' + clients.size + ')');
    });
    return;
  }

  if (req.method === 'POST') {
    let body = '';
    req.on('data', c => body += c);
    req.on('end', () => {
      body = body.trim();
      if (body) {
        lastMsg = body;
        console.log(ts(), '[→] Ход получен:', body);
        for (const c of clients) { try { c.write('data: ' + body + '\n\n'); } catch (e) { clients.delete(c); } }
      }
      res.writeHead(200, cors);
      res.end('ok');
    });
    return;
  }

  res.writeHead(404, cors);
  res.end();
});

// именованное событие: страница видит его и понимает, что связь жива
setInterval(() => { for (const c of clients) { try { c.write('event: ping\ndata: 1\n\n'); } catch (e) { clients.delete(c); } } }, 10000);

server.listen(PORT, '0.0.0.0', () => {
  console.log('====================================');
  console.log('✓ Сервер запущен и слушает порт ' + PORT);
  try { // покажем IP телефона в Wi-Fi (на некоторых Android Node не может его получить — тогда см. ifconfig)
    const ips = [];
    for (const list of Object.values(require('os').networkInterfaces()))
      for (const i of list || []) if (i.family === 'IPv4' && !i.internal) ips.push(i.address);
    if (ips.length) console.log('Адрес для планшета: ' + ips.map(x => x + ':' + PORT).join('  или  '));
  } catch (e) { console.log('IP не определился автоматически: выполни ifconfig wlan0'); }
  console.log('====================================');
});
