import { Database } from 'bun:sqlite';
import { mkdirSync } from 'fs';
import { dirname } from 'path';
import { handleDnsQuery } from './doh';

interface KVRecord {
  api_key: string;
  key: string;
  value: string;
  created_at: number;
  updated_at: number;
}

const PORT = Bun.env.PORT || 6000;
const HOSTNAME = Bun.env.HOSTNAME || '0.0.0.0';
const MAX_KEY_LENGTH = parseInt(Bun.env.MAX_KEY_LENGTH || '64');
const MAX_VALUE_LENGTH = parseInt(Bun.env.MAX_VALUE_LENGTH || String(1024 * 1024));
const DB_PATH = Bun.env.DB_PATH || './data/kv.db';
const CORS_ORIGIN = Bun.env.CORS_ORIGIN || '*';

function loadApiKeys(): Set<string> {
  const envContent = Bun.env.API_KEYS;

  if (!envContent) {
    console.warn('⚠️  WARNING: No API_KEYS found in environment. Server will reject all API requests.');
    console.warn('   Please set API_KEYS in your .env file (comma-separated)');
    return new Set();
  }

  const keys = envContent
    .split(',')
    .map((k) => k.trim())
    .filter((k) => k.length > 0);

  console.log(`✓ Loaded ${keys.length} API key(s)`);
  return new Set(keys);
}

function isValidApiKey(apiKey: string, validKeys: Set<string>): boolean {
  return validKeys.has(apiKey);
}

function initializeDatabase(db: Database): void {
  // Create table with composite primary key for data isolation per API key
  db.run(`
    CREATE TABLE IF NOT EXISTS kv_store (
      api_key TEXT NOT NULL,
      key TEXT NOT NULL,
      value TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (api_key, key)
    )
  `);

  console.log('✓ Database initialized successfully');
}

function getByteLength(str: string): number {
  return new TextEncoder().encode(str).length;
}

function validateKey(key: string): { valid: boolean; error?: string } {
  if (!key || key.trim().length === 0) {
    return { valid: false, error: 'Key cannot be empty' };
  }

  if (getByteLength(key) > MAX_KEY_LENGTH) {
    return {
      valid: false,
      error: `Key exceeds maximum length of ${MAX_KEY_LENGTH} bytes`,
    };
  }

  return { valid: true };
}

function validateValue(value: string): { valid: boolean; error?: string } {
  if (getByteLength(value) > MAX_VALUE_LENGTH) {
    return {
      valid: false,
      error: `Value exceeds maximum length of ${MAX_VALUE_LENGTH} bytes`,
    };
  }

  return { valid: true };
}

function getValue(db: Database, apiKey: string, key: string): string | null {
  const query = db.query<{ value: string }, [string, string]>(
    'SELECT value FROM kv_store WHERE api_key = ? AND key = ?',
  );
  const result = query.get(apiKey, key);
  return result ? result.value : null;
}

function setValue(db: Database, apiKey: string, key: string, value: string): void {
  const now = Date.now();
  db.run(
    `INSERT INTO kv_store (api_key, key, value, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(api_key, key) DO UPDATE SET
       value = excluded.value,
       updated_at = excluded.updated_at`,
    [apiKey, key, value, now, now],
  );
}

function getCorsHeaders(): HeadersInit {
  return {
    'Access-Control-Allow-Origin': CORS_ORIGIN,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Accept',
    'Access-Control-Max-Age': '86400',
  };
}

function errorResponse(message: string, status: number = 400): Response {
  return Response.json({ error: message }, { status, headers: getCorsHeaders() });
}

const MAX_VALUE_LENGTH_HUMAN =
  MAX_VALUE_LENGTH >= 1024 * 1024
    ? MAX_VALUE_LENGTH / (1024 * 1024) + ' MB'
    : MAX_VALUE_LENGTH >= 1024
      ? MAX_VALUE_LENGTH / 1024 + ' KB'
      : MAX_VALUE_LENGTH + ' bytes';

const HTML_UI = `<!DOCTYPE html>
<html>
<head>
  <meta charset="UTF-8">
  <title>SimpleKV - Lightweight Key-Value Store</title>
</head>
<body>
  <h1>SimpleKV</h1>
  <p><i>Lightweight HTTP-based Key-Value Store</i></p>
  <hr>
  <h2>Limits &amp; Constraints</h2>
  <ul>
    <li>Maximum key length: <b>${MAX_KEY_LENGTH} bytes</b></li>
    <li>Maximum value length: <b>${MAX_VALUE_LENGTH_HUMAN}</b></li>
    <li>Each API key has isolated storage (data is not shared between keys)</li>
  </ul>
  <hr>
  <h2>API Endpoints</h2>
  <h3>1. Read Data (GET)</h3>
  <p><b>Endpoint:</b> <tt>/api/{API_KEY}/get/{KEY}</tt></p>
  <p>Retrieve a value from your key-value store.</p>
  <p><b>Example (plain text):</b></p>
  <pre>curl http://localhost:${PORT}/api/your-api-key/get/mykey</pre>
  <p><b>Example (JSON):</b></p>
  <pre>curl -H "Accept: application/json" http://localhost:${PORT}/api/your-api-key/get/mykey</pre>
  <hr>
  <h3>2. Write Data (GET)</h3>
  <p><b>Endpoint:</b> <tt>/api/{API_KEY}/set/{KEY}/{VALUE}</tt></p>
  <p>Store a value in your key-value store via URL parameters.</p>
  <p><b>Example:</b></p>
  <pre>curl http://localhost:${PORT}/api/your-api-key/set/mykey/myvalue</pre>
  <hr>
  <h3>3. Write Data (POST)</h3>
  <p><b>Endpoint:</b> <tt>/api/{API_KEY}/set/{KEY}</tt></p>
  <p>Store a value in your key-value store via POST request body.</p>
  <p>Useful for larger values or special characters.</p>
  <p><b>Example (plain text):</b></p>
  <pre>curl -X POST http://localhost:${PORT}/api/your-api-key/set/mykey -d "your value here"</pre>
  <p><b>Example (JSON):</b></p>
  <pre>curl -X POST http://localhost:${PORT}/api/your-api-key/set/mykey \\
  -H "Content-Type: application/json" \\
  -d '{"value":"your value here"}'</pre>
  <hr>
  <p><small>Configure your API keys in the .env file</small></p>
  <p><small>Built with Bun, SQLite, and TypeScript</small></p>
</body>
</html>`;

// Ensure database directory exists
const dbDir = dirname(DB_PATH);
mkdirSync(dbDir, { recursive: true });

const db = new Database(DB_PATH);
initializeDatabase(db);
const apiKeys = loadApiKeys();

const server = Bun.serve({
  port: PORT,
  hostname: HOSTNAME,
  routes: {
    // Homepage with API documentation
    '/': new Response(HTML_UI, {
      headers: { 'Content-Type': 'text/html; charset=utf-8', ...getCorsHeaders() },
    }),

    // GET value from KV store
    '/api/:apiKey/get/:key': (req) => {
      try {
        const { apiKey, key } = req.params;

        if (!isValidApiKey(apiKey, apiKeys)) {
          return errorResponse('Invalid API key', 401);
        }

        const decodedKey = decodeURIComponent(key);

        const keyValidation = validateKey(decodedKey);
        if (!keyValidation.valid) {
          return errorResponse(keyValidation.error!, 400);
        }

        const value = getValue(db, apiKey, decodedKey);
        if (value === null) {
          return errorResponse('Key not found', 404);
        }

        // Check if client wants JSON response
        const acceptHeader = req.headers.get('accept') || '';
        if (acceptHeader.includes('application/json')) {
          // Try to parse value as JSON
          let parsedValue: any;
          try {
            parsedValue = JSON.parse(value);
          } catch {
            parsedValue = value;
          }
          return Response.json({ value: parsedValue }, { headers: getCorsHeaders() });
        }

        return new Response(value, {
          headers: { 'Content-Type': 'text/plain; charset=utf-8', ...getCorsHeaders() },
        });
      } catch (error) {
        console.error('Error in /api/get:', error);
        return errorResponse('Internal server error', 500);
      }
    },

    // SET value via GET request
    '/api/:apiKey/set/:key/:value': (req) => {
      try {
        const { apiKey, key, value } = req.params;

        if (!isValidApiKey(apiKey, apiKeys)) {
          return errorResponse('Invalid API key', 401);
        }

        const decodedKey = decodeURIComponent(key);
        const decodedValue = decodeURIComponent(value);

        const keyValidation = validateKey(decodedKey);
        if (!keyValidation.valid) {
          return errorResponse(keyValidation.error!, 400);
        }

        const valueValidation = validateValue(decodedValue);
        if (!valueValidation.valid) {
          return errorResponse(valueValidation.error!, 400);
        }

        setValue(db, apiKey, decodedKey, decodedValue);

        return new Response('OK', {
          headers: { 'Content-Type': 'text/plain; charset=utf-8', ...getCorsHeaders() },
        });
      } catch (error) {
        console.error('Error in /api/set (GET):', error);
        return errorResponse('Internal server error', 500);
      }
    },

    // SET value via POST request
    '/api/:apiKey/set/:key': {
      OPTIONS: () => {
        return new Response(null, { status: 204, headers: getCorsHeaders() });
      },
      POST: async (req) => {
        try {
          const { apiKey, key } = req.params;

          if (!isValidApiKey(apiKey, apiKeys)) {
            return errorResponse('Invalid API key', 401);
          }

          const decodedKey = decodeURIComponent(key);

          const keyValidation = validateKey(decodedKey);
          if (!keyValidation.valid) {
            return errorResponse(keyValidation.error!, 400);
          }

          // Check if client is sending JSON
          const contentType = req.headers.get('content-type') || '';
          let value: string;

          if (contentType.includes('application/json')) {
            try {
              const json = await req.json();
              if (!json || typeof json.value === 'undefined') {
                return errorResponse('JSON body must contain "value" field', 400);
              }
              value = JSON.stringify(json.value);
            } catch {
              return errorResponse('Invalid JSON in request body', 400);
            }
          } else {
            value = await req.text();
          }

          if (value.length === 0) {
            return errorResponse('Request body cannot be empty', 400);
          }

          const valueValidation = validateValue(value);
          if (!valueValidation.valid) {
            return errorResponse(valueValidation.error!, 400);
          }

          setValue(db, apiKey, decodedKey, value);

          return new Response('OK', {
            headers: { 'Content-Type': 'text/plain; charset=utf-8', ...getCorsHeaders() },
          });
        } catch (error) {
          console.error('Error in /api/set (POST):', error);
          return errorResponse('Internal server error', 500);
        }
      },
    },

    // DoH (DNS over HTTPS) endpoint
    '/api/:apiKey/dns-query': {
      OPTIONS: () => {
        return new Response(null, { status: 204, headers: getCorsHeaders() });
      },
      GET: async (req) => {
        const utils = { db, apiKeys, getValue, getCorsHeaders, errorResponse };
        return handleDnsQuery(req, 'GET', utils);
      },
      POST: async (req) => {
        const utils = { db, apiKeys, getValue, getCorsHeaders, errorResponse };
        return handleDnsQuery(req, 'POST', utils);
      },
    },
  },

  fetch(req) {
    // Handle OPTIONS requests for CORS preflight
    if (req.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: getCorsHeaders() });
    }
    return errorResponse('Not found', 404);
  },
});

console.log(`\n🚀 SimpleKV server running at ${server.url}`);
console.log(`📝 View documentation at ${server.url}\n`);
