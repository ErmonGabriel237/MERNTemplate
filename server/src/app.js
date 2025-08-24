const express = require('express');
const dotenv = require('dotenv');
const admin = require('firebase-admin');
const apiRoutes = require('./routes/api');
const { connectDB } = require('./config/db');

// Load environment variables
dotenv.config();
console.log('NOTCHPAY_PRIVATE_KEY:', process.env.NOTCHPAY_PRIVATE_KEY); // Debug

const app = express();

// Add body parser middleware
app.use(express.json()); // Parse JSON bodies

// Routes
app.use('/api', apiRoutes);

// Initialize MongoDB connection
connectDB()
  .then(() => {
    const port = process.env.PORT || 3000;
    app.listen(port, () => console.log(`Ocali server running on port ${port}`));
  })
  .catch(err => {
    console.error('Failed to start server:', err.message);
    process.exit(1);
  });

module.exports = app;