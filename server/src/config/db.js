const mongoose = require('mongoose');

let db = null;

async function connectDB() {
  if (db) return db;
  try {
    await mongoose.connect(process.env.MONGO_URI, {
      useNewUrlParser: true,
      useUnifiedTopology: true,
    });
    console.log('MongoDB connected:', process.env.MONGO_URI);
    db = mongoose.connection.db;
    return db;
  } catch (error) {
    console.error('MongoDB connection error:', error.message);
    throw new Error('Database not connected');
  }
}

function getDB() {
  if (!db) {
    throw new Error('Database not connected');
  }
  return db;
}

module.exports = { connectDB, getDB };