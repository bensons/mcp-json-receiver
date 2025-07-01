import fs from 'fs';
import path from 'path';
import { EventEmitter } from 'events';

const STORAGE_FILE = './messages.json';
const LOCK_FILE = './messages.lock';

class MessageStore extends EventEmitter {
  constructor() {
    super();
    this.ensureStorageFile();
  }

  ensureStorageFile() {
    if (!fs.existsSync(STORAGE_FILE)) {
      fs.writeFileSync(STORAGE_FILE, JSON.stringify({ messages: [], resourceVersion: 1 }));
    }
  }

  acquireLock(timeout = 5000) {
    const startTime = Date.now();
    while (fs.existsSync(LOCK_FILE)) {
      if (Date.now() - startTime > timeout) {
        throw new Error('Failed to acquire lock');
      }
      // Wait a bit before retrying
      const waitTime = 10;
      const endTime = Date.now() + waitTime;
      while (Date.now() < endTime) {
        // Busy wait
      }
    }
    fs.writeFileSync(LOCK_FILE, process.pid.toString());
  }

  releaseLock() {
    if (fs.existsSync(LOCK_FILE)) {
      fs.unlinkSync(LOCK_FILE);
    }
  }

  readStore() {
    try {
      const data = fs.readFileSync(STORAGE_FILE, 'utf8');
      return JSON.parse(data);
    } catch (error) {
      console.error('Error reading storage file:', error);
      return { messages: [], resourceVersion: 1 };
    }
  }

  writeStore(data) {
    fs.writeFileSync(STORAGE_FILE, JSON.stringify(data, null, 2));
  }

  addMessage(jsonData) {
    this.acquireLock();
    try {
      const store = this.readStore();
      const message = {
        id: Date.now().toString(),
        timestamp: new Date().toISOString(),
        data: jsonData
      };
      store.messages.push(message);
      store.resourceVersion++;
      this.writeStore(store);
      
      // Emit event for new message
      this.emit('messageAdded', {
        uri: 'json://messages',
        resourceVersion: store.resourceVersion
      });
      
      return message;
    } finally {
      this.releaseLock();
    }
  }

  getAllMessages() {
    this.acquireLock();
    try {
      const store = this.readStore();
      return store.messages;
    } finally {
      this.releaseLock();
    }
  }

  removeMessage(messageId) {
    this.acquireLock();
    try {
      const store = this.readStore();
      const messageIndex = store.messages.findIndex(m => m.id === messageId);
      if (messageIndex === -1) {
        throw new Error('Message not found');
      }
      const message = store.messages[messageIndex];
      store.messages.splice(messageIndex, 1);
      store.resourceVersion++;
      this.writeStore(store);
      
      // Emit event for message removal
      this.emit('messageRemoved', {
        uri: 'json://messages',
        resourceVersion: store.resourceVersion
      });
      
      return message;
    } finally {
      this.releaseLock();
    }
  }

  removeAllMessages() {
    this.acquireLock();
    try {
      const store = this.readStore();
      const allMessages = [...store.messages];
      store.messages = [];
      store.resourceVersion++;
      this.writeStore(store);
      
      // Emit event for all messages removal
      this.emit('messagesCleared', {
        uri: 'json://messages',
        resourceVersion: store.resourceVersion
      });
      
      return allMessages;
    } finally {
      this.releaseLock();
    }
  }

  getResourceVersion() {
    this.acquireLock();
    try {
      const store = this.readStore();
      return store.resourceVersion;
    } finally {
      this.releaseLock();
    }
  }
}

export default new MessageStore();
