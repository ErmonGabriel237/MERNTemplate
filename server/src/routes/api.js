const express = require('express');
const admin = require('firebase-admin');
const { NotchPay, NotchPayConfig } = require('notchpay-api');
const crypto = require('crypto');
const axios = require('axios');
const { getDB } = require('../config/db');

const router = express.Router();

// Initialize Notch Pay
const notchPayConfig = {
  endpoint: 'api.notchpay.co',
  publicKey: process.env.NOTCHPAY_PUBLIC_KEY,
  secretKey: process.env.NOTCHPAY_PRIVATE_KEY,
};
console.log('Notch Pay config:', {
  endpoint: notchPayConfig.endpoint,
  publicKey: notchPayConfig.publicKey ? 'Set' : 'Missing',
  secretKey: notchPayConfig.secretKey ? 'Set' : 'Missing',
}); // Debug
const notchPay = new NotchPay(notchPayConfig);

// Verify webhook signature
const verifyWebhookSignature = (req, secret) => {
  const signature = req.headers['x-notch-signature'];
  if (!signature) {
    throw new Error('No signature provided');
  }
  const payload = JSON.stringify(req.body);
  const computedSignature = crypto
    .createHmac('sha256', secret)
    .update(payload)
    .digest('hex');
  return computedSignature === signature;
};

// Signup route
router.post('/signup', async (req, res) => {
  try {
    const { email, password } = req.body;
    if (!email || !password) {
      return res.status(400).json({ error: 'Email and password required' });
    }
    const userRecord = await admin.auth().createUser({ email, password });
    const db = getDB();
    await db.collection('users').insertOne({
      firebaseUid: userRecord.uid,
      email,
      subscription: { plan: null, status: 'inactive', amount: 0 },
      createdAt: new Date(),
    });
    res.status(201).json({ message: 'User created', uid: userRecord.uid });
  } catch (error) {
    console.error('Signup error:', error.message);
    res.status(400).json({ error: error.message });
  }
});

// Login route
router.post('/login', async (req, res) => {
  try {
    const { idToken } = req.body;
    if (!idToken) {
      return res.status(400).json({ error: 'ID token required' });
    }
    const decodedToken = await admin.auth().verifyIdToken(idToken);
    const db = getDB();
    const user = await db.collection('users').findOne({ firebaseUid: decodedToken.uid });
    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }
    res.json({ message: 'Login successful', uid: decodedToken.uid });
  } catch (error) {
    console.error('Login error:', error.message);
    res.status(400).json({ error: error.message });
  }
});

// Create Notch Pay payment
router.post('/payments', async (req, res) => {
  try {
    // Check if req.body exists
    if (!req.body) {
      return res.status(400).json({ error: 'Request body is missing or invalid' });
    }
    const { email, phone, amount, plan } = req.body;
    if (!email && !phone) {
      return res.status(400).json({ error: 'Email or phone required' });
    }
    if (!amount || !plan) {
      return res.status(400).json({ error: 'Amount and plan required' });
    }
    if (!Number.isInteger(amount) || amount < 100) {
      return res.status(400).json({ error: 'Amount must be an integer and at least 100 XAF' });
    }
    const paymentData = {
      amount: amount * 100, // Convert to cents
      currency: 'XAF',
      email: email || undefined,
      phone: phone || undefined,
      reference: `order_${Date.now()}`,
      description: `Subscription for ${plan} plan`,
      callback_url: 'http://localhost:3000/api/callback',
      return_url: 'http://localhost:3000/api/callback',
      metadata: { plan },
    };
    console.log('Payment data sent to Notch Pay:', JSON.stringify(paymentData, null, 2));
    const payment = await notchPay.payments.initialize(paymentData).catch(error => {
      throw new Error(`Notch Pay API error: ${error.response?.status || error.code || 'Unknown'} - ${error.response?.data?.message || error.message}`);
    });
    console.log('Notch Pay full response:', JSON.stringify(payment, null, 2));
    if (!payment || !payment.transaction || !payment.transaction.reference || !payment.authorization_url) {
      throw new Error(`Invalid Notch Pay response: ${JSON.stringify(payment)}`);
    }
    const db = getDB();
    await db.collection('payments').insertOne({
      email,
      phone,
      amount,
      plan,
      status: 'pending',
      reference: payment.transaction.reference,
      createdAt: new Date(),
    });
    res.json({
      paymentUrl: payment.authorization_url,
      reference: payment.transaction.reference,
    });
  } catch (error) {
    console.error('Notch Pay error:', error.message, error.response?.data || error);
    if (error.message.includes('ENOTFOUND')) {
      res.status(503).json({ error: 'Unable to reach Notch Pay API. Check network or DNS settings.' });
    } else if (error.message.includes('Database not connected')) {
      res.status(503).json({ error: 'Payment initialization failed: Database not connected' });
    } else if (error.message.includes('401')) {
      res.status(401).json({ error: 'Payment initialization failed: Invalid Notch Pay API credentials' });
    } else {
      res.status(400).json({ error: `Payment initialization failed: ${error.message}` });
    }
  }
});

// Notch Pay callback
router.get('/callback', async (req, res) => {
  try {
    const { reference } = req.query;
    if (!reference) {
      return res.status(400).json({ error: 'Reference query parameter required' });
    }
    let response;
    try {
      // Try with Bearer prefix
      response = await axios.get(`https://api.notchpay.co/payments/${reference}`, {
        headers: {
          Authorization: `Bearer ${process.env.NOTCHPAY_PRIVATE_KEY}`,
        },
      });
    } catch (error) {
      if (error.response?.status === 401) {
        // Fallback to no Bearer prefix
        response = await axios.get(`https://api.notchpay.co/payments/${reference}`, {
          headers: {
            Authorization: process.env.NOTCHPAY_PRIVATE_KEY,
          },
        }).catch(err => {
          throw new Error(`Notch Pay API error: ${err.response?.status} - ${err.response?.data?.message || err.message}`);
        });
      } else {
        throw error;
      }
    }
    const payment = response.data;
    console.log('Payment verification response:', JSON.stringify(payment, null, 2));
    if (!payment || !payment.transaction) {
      throw new Error(`Invalid verification response: ${JSON.stringify(payment)}`);
    }
    const db = getDB();
    const paymentStatus = payment.transaction.status;
    if (paymentStatus === 'complete') {
      await db.collection('payments').updateOne(
        { reference },
        { $set: { status: 'completed', updatedAt: new Date() } }
      );
      await db.collection('users').updateOne(
        { email: payment.transaction.customer.email },
        {
          $set: {
            subscription: {
              plan: payment.transaction.metadata.plan,
              status: 'active',
              amount: payment.transaction.amount / 100,
              lastPayment: new Date(),
            },
          },
        }
      );
      res.json({ message: 'Payment successful', reference });
    } else {
      res.status(400).json({ error: 'Payment not completed', status: paymentStatus });
    }
  } catch (error) {
    console.error('Callback error:', error.message, error.response?.data || error);
    res.status(500).json({ error: `Payment verification failed: ${error.message}` });
  }
});

// Notch Pay webhook
router.post('/webhooks', async (req, res) => {
  try {
    // Verify webhook signature
    if (!verifyWebhookSignature(req, process.env.NOTCHPAY_WEBHOOK_SECRET)) {
      console.error('Invalid webhook signature');
      return res.status(401).json({ error: 'Invalid webhook signature' });
    }

    const { event, data } = req.body;
    console.log('Webhook received:', JSON.stringify(req.body, null, 2));
    if (!data || !data.reference || !data.amount || !data.metadata || !data.customer.email) {
      return res.status(400).json({ error: 'Invalid webhook data' });
    }

    const db = getDB();
    switch (event) {
      case 'payment.complete':
        await db.collection('payments').updateOne(
          { reference: data.reference },
          { $set: { status: 'completed', updatedAt: new Date() } }
        );
        await db.collection('users').updateOne(
          { email: data.customer.email },
          {
            $set: {
              subscription: {
                plan: data.metadata.plan,
                status: 'active',
                amount: data.amount / 100,
                lastPayment: new Date(),
              },
            },
          }
        );
        res.status(200).send('Webhook received');
        break;
      case 'payment.failed':
        await db.collection('payments').updateOne(
          { reference: data.reference },
          { $set: { status: 'failed', updatedAt: new Date() } }
        );
        res.status(200).send('Webhook received');
        break;
      default:
        console.log(`Unhandled event: ${event}`);
        res.status(200).send('Event ignored');
    }
  } catch (error) {
    console.error('Webhook error:', error.message);
    res.status(500).json({ error: error.message });
  }
});

module.exports = router;