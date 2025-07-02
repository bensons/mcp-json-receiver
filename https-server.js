import https from 'https';
import fs from 'fs';
import messageStore from './message-store.js';

const config = JSON.parse(fs.readFileSync('./config.json', 'utf8'));

function logMessage(message) {
  const timestamp = new Date().toISOString();
  const logEntry = `${timestamp} - ${JSON.stringify(message)}\n`;
  fs.appendFileSync(config.logging.logFilePath, logEntry);
}

function logAccess(accessInfo) {
  const timestamp = new Date().toISOString();
  const logEntry = JSON.stringify({
    timestamp,
    ...accessInfo
  }) + '\n';
  fs.appendFileSync(config.logging.accessLogPath, logEntry);
}

function getClientIP(req) {
  return req.headers['x-forwarded-for'] ||
         req.headers['x-real-ip'] ||
         req.connection.remoteAddress ||
         req.socket.remoteAddress ||
         (req.connection.socket ? req.connection.socket.remoteAddress : null) ||
         'unknown';
}

function maskAuthHeader(authHeader) {
  if (!authHeader) return null;
  if (authHeader.startsWith('Bearer ')) {
    const token = authHeader.substring(7);
    if (token.length <= 8) {
      return 'Bearer ***';
    }
    return `Bearer ${token.substring(0, 4)}***${token.substring(token.length - 4)}`;
  }
  return '***';
}

const httpsServer = https.createServer({
  key: fs.readFileSync(config.tls.keyPath),
  cert: fs.readFileSync(config.tls.certPath)
}, (req, res) => {
  const startTime = Date.now();
  const clientIP = getClientIP(req);
  const userAgent = req.headers['user-agent'] || 'unknown';
  const contentType = req.headers['content-type'] || null;
  const authHeader = req.headers.authorization;

  // Prepare base access log info
  const baseAccessInfo = {
    clientIP,
    method: req.method,
    url: req.url,
    httpVersion: req.httpVersion,
    userAgent,
    contentType,
    authorization: maskAuthHeader(authHeader)
  };

  // Override res.end to capture response info
  const originalEnd = res.end;
  res.end = function(chunk, encoding) {
    const processingTime = Date.now() - startTime;
    const contentLength = res.getHeader('content-length') || (chunk ? Buffer.byteLength(chunk, encoding) : 0);

    logAccess({
      ...baseAccessInfo,
      statusCode: res.statusCode,
      contentLength,
      processingTimeMs: processingTime
    });

    originalEnd.call(this, chunk, encoding);
  };

  if ((req.method === 'PUT' || req.method === 'POST') && req.url === '/json') {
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

        // Log the error in access log
        const processingTime = Date.now() - startTime;
        logAccess({
          ...baseAccessInfo,
          statusCode: 400,
          contentLength: 0,
          processingTimeMs: processingTime,
          error: error.message
        });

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
