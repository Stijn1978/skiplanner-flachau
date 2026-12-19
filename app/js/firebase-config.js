// Firebase-koppeling voor groepsposities en gedane pistes.
// Plak hier de gegevens uit de Firebase-console (Projectinstellingen → Jouw apps → Web-app → Config).
// Die gegevens zijn niet geheim: de toegang wordt geregeld door de regels in de database (zie README).
// Zolang firebaseConfig null is, werkt de app gewoon alleen op dit toestel.
export const firebaseConfig = null;
/* Voorbeeld:
export const firebaseConfig = {
  apiKey: "AIza…",
  authDomain: "skiplanner-flachau.firebaseapp.com",
  databaseURL: "https://skiplanner-flachau-default-rtdb.europe-west1.firebasedatabase.app",
  projectId: "skiplanner-flachau",
  appId: "1:…:web:…"
};
*/

// Groepscode: iedereen met dezelfde code ziet elkaar. Willekeurig gekozen, zodat niemand het raadt.
export const GROUP_CODE = 'ski-e0095c557289';
