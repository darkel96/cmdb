/**
 * Zustand des Schemas cmdb (Migrationen eingespielt?), gesetzt beim Start in admin.ts. Eigenes Modul ohne Importe,
 * damit auch db.ts es nutzen kann, ohne einen Importzyklus mit admin.ts.
 */
export const schemaState: { ready: boolean; error?: string } = { ready: false };
