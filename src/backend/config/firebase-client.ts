import { initializeApp } from "firebase/app";
import { getAuth, signInAnonymously } from "firebase/auth";
import { getFirestore, setLogLevel } from "firebase/firestore";
import { getStorage } from "firebase/storage";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const configPath = path.join(process.cwd(), "firebase-applet-config.json");
const firebaseConfig = JSON.parse(fs.readFileSync(configPath, "utf-8"));

const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
const dbId = firebaseConfig.firestoreDatabaseId === "(default)" ? undefined : firebaseConfig.firestoreDatabaseId;

// Set log level to 'error' to suppress verbose SDK diagnostic logs and BloomFilter errors
setLogLevel('error');

export const db = getFirestore(app, dbId);
export const storage = getStorage(app);

let isAuthed = false;
let authPromise: Promise<void> | null = null;

export async function ensureAuth() {
  if (isAuthed) return;
  if (authPromise) return authPromise;

  authPromise = (async () => {
    try {
      if (auth.currentUser) {
        isAuthed = true;
        return;
      }
      const userCredential = await signInAnonymously(auth);
      isAuthed = true;
      console.log("Backend Client SDK: Anonymous Auth successful. UID:", userCredential.user.uid);
    } catch (error: any) {
      // In environments where Anonymous Auth provider is disabled or restricted in Firebase Console,
      // the backend communicates directly with Firestore using deployed security rules.
      isAuthed = true;
      if (error.code !== "auth/admin-restricted-operation") {
        console.warn("Backend Client SDK Auth notice:", error.message || error.code);
      }
    }
  })();

  return authPromise;
}
