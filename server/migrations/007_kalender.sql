-- 007: Kalender-Abo „Auslaufender Support“: ein persönlicher Token je Person. Gespeichert wird nur der SHA-256-Hash
-- des Tokens, nie der Token selbst. Groups: AD-Gruppen (CN) aus der Sitzung beim Erzeugen, damit der Dienst beim
-- Abruf ohne Sitzung Rolle und Rechte neu bestimmen kann (CMDB_ADMINS und Admin-Gruppe gelten bei jedem Abruf).
-- Dazu ein Index für den globalen Änderungsverlauf (Abfrage nach Zeitraum). dbo bleibt unverändert.

CREATE TABLE cmdb.CalendarToken (
  Username    nvarchar(64)  NOT NULL CONSTRAINT PK_CalendarToken PRIMARY KEY,
  TokenHash   binary(32)    NOT NULL,
  DisplayName nvarchar(200) NULL,
  -- JSON: ["gruppe-a", "gruppe-b"]
  Groups      nvarchar(max) NULL,
  CreatedAt   datetime2(0)  NOT NULL CONSTRAINT DF_CalendarToken_CreatedAt DEFAULT SYSUTCDATETIME(),
  LastUsedAt  datetime2(0)  NULL
);
CREATE UNIQUE INDEX UX_CalendarToken_TokenHash ON cmdb.CalendarToken (TokenHash);

CREATE INDEX IX_ChangeLog_At ON cmdb.ChangeLog (At DESC, Id DESC);
