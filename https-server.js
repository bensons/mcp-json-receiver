import https from 'https';
import fs from 'fs';
import messageStore from './message-store.js';

const config = JSON.parse(fs.readFileSync('./config.json', 'utf8'));

function logMessage(message) {
  const timestamp = new Date().toISOString();
  const logEntry = `${timestamp} - ${JSON.stringify(message)}\n`;
  fs.appendFileSync(config.logging.logFilePath, logEntry);
}

const httpsServer = https.createServer({
  key: fs.readFileSync(config.tls.keyPath),
  cert: fs.readFileSync(config.tls.certPath)
}, (req, res) => {
  if (req.method === 'PUT' && req.url === '/json') {
    const authHeader = req.headers.authorization;
    if (!authHeader || authHeader !== `Bearer ${config.https.authToken}`) {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Unauthorized' }));
      return;
    }

    let body = '';
    req.on('data', chunk => {
      body += chunk.toString();
    });

    req.on('end', () => {
      try {
        const jsonData = JSON.parse(body);
        const message = messageStore.addMessage(jsonData);
        logMessage(jsonData);
        
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ status: 'success', id: message.id }));
      } catch (error) {
        console.error('Error processing request:', error);
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Invalid JSON' }));
      }
    });
  } else {
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Not found' }));
  }
});

httpsServer.listen(config.https.port, () => {
  console.error(`HTTPS server listening on port ${config.https.port}`);
});

// Handle graceful shutdown
process.on('SIGINT', () => {
  console.error('Shutting down HTTPS server...');
  httpsServer.close(() => {
    console.error('HTTPS server closed');
    process.exit(0);
  });
});

process.on('SIGTERM', () => {
  console.error('Shutting down HTTPS server...');
  httpsServer.close(() => {
    console.error('HTTPS server closed');
    process.exit(0);
  });
});
