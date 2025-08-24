const mongoose = require('mongoose');

const userSchema = new mongoose.Schema({
  firebaseUid: { type: String, required: true, unique: true },
  email: { type: String, required: true, unique: true },
  subscription: {
    plan: { type: String, enum: ['monthly', 'quarterly', 'yearly'], default: null },
    status: { type: String, enum: ['active', 'inactive'], default: 'inactive' },
    amount: { type: Number, default: 0 },
    lastPayment: { type: Date },
  },
  createdAt: { type: Date, default: Date.now },
});

module.exports = mongoose.model('User', userSchema);