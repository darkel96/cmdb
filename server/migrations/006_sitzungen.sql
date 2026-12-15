-- 006: Widerruf von Sitzungen. Das Session-Cookie bleibt zustandslos; hier stehen nur widerrufene Sitzungen
-- (Abmelden, Spalte Sid) und „alle Sitzungen einer Person beenden“ (Username + IssuedBefore als Unix-Zeit in Sekunden).
-- Einträge werden nach ExpiresAt (Ende der längsten möglichen Sitzung) gelöscht. dbo bleibt unverändert.

CREATE TABLE cmdb.SessionRevocation (
  Id int IDENTITY(1,1) NOT NULL CONSTRAINT PK_SessionRevocation PRIMARY KEY,
  Sid varchar(64) NULL,
  Username nvarchar(64) NULL,
  IssuedBefore bigint NULL,
  ExpiresAt datetime2(0) NOT NULL,
  RevokedBy nvarchar(64) NOT NULL,
  At datetime2(0) NOT NULL CONSTRAINT DF_SessionRevocation_At DEFAULT SYSUTCDATETIME(),
  CONSTRAINT CK_SessionRevocation_Kind CHECK (Sid IS NOT NULL OR (Username IS NOT NULL AND IssuedBefore IS NOT NULL))
);

CREATE INDEX IX_SessionRevocation_ExpiresAt ON cmdb.SessionRevocation (ExpiresAt);
