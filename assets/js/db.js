/**
 * ============================================================
 * MODULE: db.js
 * FUNCTION: Local database via IndexedDB for ChessHub.
 *           Stores courses without the 5MB limit.
 * ============================================================
 */

(function (global) {
  'use strict';

  const DB_NAME = 'ChessHubDB';
  const DB_VERSION = 1;
  const STORE_COURSES = 'courses';

  const dbPromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = (e) => {
      const db = e.target.result;
      if (!db.objectStoreNames.contains(STORE_COURSES)) {
        db.createObjectStore(STORE_COURSES, { keyPath: 'id' });
      }
    };

    request.onsuccess = (e) => resolve(e.target.result);
    request.onerror = (e) => reject(e.target.error);
  });

  global.ChessDB = {
    /** Returns all courses ordered by date (most recent first) */
    async getAllCourses() {
      const db = await dbPromise;
      return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_COURSES, 'readonly');
        const store = tx.objectStore(STORE_COURSES);
        const request = store.getAll();

        request.onsuccess = () => {
          const courses = request.result || [];
          courses.sort((a, b) => new Date(b.addedAt) - new Date(a.addedAt));
          resolve(courses);
        };
        request.onerror = () => reject(request.error);
      });
    },

    /** Returns a specific course by ID */
    async getCourse(id) {
      const db = await dbPromise;
      return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_COURSES, 'readonly');
        const store = tx.objectStore(STORE_COURSES);
        const request = store.get(id);

        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
    },

    /** Saves or updates a course */
    async saveCourse(course) {
      const db = await dbPromise;
      return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_COURSES, 'readwrite');
        const store = tx.objectStore(STORE_COURSES);
        store.put(course);

        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    },

    /** Deletes a course by ID */
    async deleteCourse(id) {
      const db = await dbPromise;
      return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_COURSES, 'readwrite');
        const store = tx.objectStore(STORE_COURSES);
        store.delete(id);

        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    },

    /** Imports an array of courses at once (for Restore) */
    async importCourses(courses) {
      const db = await dbPromise;
      return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_COURSES, 'readwrite');
        const store = tx.objectStore(STORE_COURSES);

        // Clear everything before importing
        store.clear();

        courses.forEach(course => {
          store.put(course);
        });

        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    }
  };

})(window);
