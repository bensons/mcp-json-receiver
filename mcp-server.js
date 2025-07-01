import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListResourcesRequestSchema, ReadResourceRequestSchema, ListToolsRequestSchema, SubscribeRequestSchema, UnsubscribeRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import messageStore from './message-store.js';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

// Ensure no accidental STDOUT pollution - redirect console.log to STDERR
console.log = console.error;

// Load configuration
const config = JSON.parse(fs.readFileSync('./config.json', 'utf8'));

// Track subscriptions
const subscriptions = new Set();

// Get current directory
const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const MESSAGES_FILE = join(__dirname, 'messages.json');

// Track last known resource version
let lastResourceVersion = 0;

const mcpServer = new Server(
  {
    name: config.mcp?.serverName || 'mcp-json-receiver',
    version: '1.0.0',
  },
  {
    capabilities: {
      resources: {
        subscribe: true,
      },
      tools: {},
    },
    instructions: "Welcome to the JSON Receiver MCP Server!\n\nThis server receives JSON messages via HTTPS and makes them available through MCP.\n\n## How to use:\n\n1. **Subscribe to updates**: Subscribe to the 'json://messages' resource to receive notifications when new messages arrive:\n   - Use the subscribe method with uri: 'json://messages'\n\n2. **View all messages**: Read the 'json://messages' resource to see all stored messages\n\n3. **Retrieve messages**: Use the available tools to retrieve and remove messages:\n   - 'retrieve_message': Get a single message by ID (removes it from storage)\n   - 'retrieve_all_messages': Get all messages at once (clears storage)\n\n4. **Send JSON messages**: External systems can send JSON to:\n   - URL: https://localhost:" + (config.https?.port || 8443) + "/json\n   - Method: PUT\n   - Header: Authorization: Bearer <token>\n   - Content-Type: application/json\n\nMessages are stored persistently and will be available until retrieved."
  }
);

mcpServer.setRequestHandler(ListResourcesRequestSchema, async () => {
  return {
    resources: [
      {
        uri: 'json://messages',
        name: 'JSON Messages',
        description: 'All received JSON messages',
        mimeType: 'application/json',
      },
    ],
  };
});

mcpServer.setRequestHandler(ListToolsRequestSchema, async () => {
  return {
    tools: [
      {
        name: 'retrieve_message',
        description: 'Retrieve and remove a single message by ID',
        inputSchema: {
          type: 'object',
          properties: {
            id: {
              type: 'string',
              description: 'The ID of the message to retrieve',
            },
          },
          required: ['id'],
        },
      },
      {
        name: 'retrieve_all_messages',
        description: 'Retrieve and remove all stored messages',
        inputSchema: {
          type: 'object',
          properties: {},
        },
      },
    ],
  };
});

mcpServer.setRequestHandler(ReadResourceRequestSchema, async (request) => {
  if (request.params.uri === 'json://messages') {
    const messages = messageStore.getAllMessages();
    return {
      contents: [
        {
          uri: 'json://messages',
          mimeType: 'application/json',
          text: JSON.stringify(messages, null, 2),
        },
      ],
    };
  }
  throw new Error(`Unknown resource: ${request.params.uri}`);
});

mcpServer.setRequestHandler(CallToolRequestSchema, async (request) => {
  if (request.params.name === 'retrieve_message') {
    const messageId = request.params.arguments?.id;
    if (!messageId) {
      throw new Error('Message ID is required');
    }

    try {
      const message = messageStore.removeMessage(messageId);
      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(message, null, 2),
          },
        ],
      };
    } catch (error) {
      throw new Error(error.message);
    }
  }

  if (request.params.name === 'retrieve_all_messages') {
    const allMessages = messageStore.removeAllMessages();
    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify(allMessages, null, 2),
        },
      ],
    };
  }

  throw new Error(`Unknown tool: ${request.params.name}`);
});

mcpServer.setRequestHandler(SubscribeRequestSchema, async (request) => {
  const { uri } = request.params;
  if (uri === 'json://messages') {
    subscriptions.add(uri);
    return {};
  }
  throw new Error(`Unknown resource: ${uri}`);
});

mcpServer.setRequestHandler(UnsubscribeRequestSchema, async (request) => {
  const { uri } = request.params;
  if (uri === 'json://messages') {
    subscriptions.delete(uri);
    return {};
  }
  throw new Error(`Unknown resource: ${uri}`);
});

async function runMcpServer() {
  const transport = new StdioServerTransport();
  await mcpServer.connect(transport);
  
  // Initialize last known resource version
  try {
    lastResourceVersion = messageStore.getResourceVersion();
  } catch (error) {
    console.error('Failed to get initial resource version:', error);
  }
  
  // Set up event listeners for message store changes (handles same-process events)
  messageStore.on('messageAdded', (event) => {
    if (subscriptions.has(event.uri)) {
      mcpServer.sendResourceUpdated({
        uri: event.uri
      });
    }
  });
  
  messageStore.on('messageRemoved', (event) => {
    if (subscriptions.has(event.uri)) {
      mcpServer.sendResourceUpdated({
        uri: event.uri
      });
    }
  });
  
  messageStore.on('messagesCleared', (event) => {
    if (subscriptions.has(event.uri)) {
      mcpServer.sendResourceUpdated({
        uri: event.uri
      });
    }
  });
  
  // Set up file watcher for cross-process notifications
  let watcherTimeout = null;
  fs.watch(MESSAGES_FILE, (eventType, filename) => {
    // Debounce file change events
    if (watcherTimeout) {
      clearTimeout(watcherTimeout);
    }
    
    watcherTimeout = setTimeout(() => {
      try {
        const currentVersion = messageStore.getResourceVersion();
        if (currentVersion !== lastResourceVersion) {
          lastResourceVersion = currentVersion;
          // Send notification to subscribed clients
          if (subscriptions.has('json://messages')) {
            mcpServer.sendResourceUpdated({
              uri: 'json://messages'
            });
          }
        }
      } catch (error) {
        console.error('Error handling file change:', error);
      }
    }, 100); // 100ms debounce
  });
  
  // Only log to STDERR to avoid interfering with STDIO protocol
  console.error('MCP Server running on stdio');
}

// Handle errors without polluting STDOUT
process.on('uncaughtException', (error) => {
  console.error('Uncaught exception:', error);
  process.exit(1);
});

process.on('unhandledRejection', (reason, promise) => {
  console.error('Unhandled Rejection at:', promise, 'reason:', reason);
  process.exit(1);
});

runMcpServer().catch((error) => {
  console.error('Failed to start MCP server:', error);
  process.exit(1);
});
