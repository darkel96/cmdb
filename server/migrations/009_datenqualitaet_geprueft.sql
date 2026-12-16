-- 009: Datenqualität „als geprüft markieren“. Ein Vermerk je Befund (Bereich, Eintrag, Prüfung) mit dem Problemtext
-- beim Markieren: ändert sich der Befund (z. B. ein weiterer doppelter Hostname), gilt der Vermerk nicht mehr.
-- dbo bleibt unverändert.

CREATE TABLE cmdb.QualityAck (
  Area      nvarchar(40)   NOT NULL,
  ItemId    int            NOT NULL,
  CheckId   nvarchar(40)   NOT NULL,
  Problem   nvarchar(1000) NOT NULL,
  Note      nvarchar(500)  NULL,
  Username  nvarchar(64)   NOT NULL,
  At        datetime2(0)   NOT NULL CONSTRAINT DF_QualityAck_At DEFAULT SYSUTCDATETIME(),
  CONSTRAINT PK_QualityAck PRIMARY KEY (Area, ItemId, CheckId)
);
