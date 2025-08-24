const functions = require('firebase-functions');
const admin = require('firebase-admin');

admin.initializeApp();

// Créer un utilisateur dans Firestore après inscription
exports.createUser = functions.auth.user().onCreate(async (user) => {
  await admin.firestore().collection('users').doc(user.uid).set({
    email: user.email,
    role: 'reader',
    createdAt: admin.firestore.FieldValue.serverTimestamp(),
  });
  console.log('Utilisateur créé dans Firestore:', user.uid);
  return null;
});