-- 010: Beziehungen zwischen Systemen (z. B. Windows-Lizenz ↔ Server, VM ↔ Host). Ungerichtet: das Paar steht in
-- fester Reihenfolge (kleinerer Bereich bzw. kleinere Nummer zuerst), damit A–B und B–A dieselbe Beziehung sind.
-- dbo bleibt unverändert.

CREATE TABLE cmdb.Relation (
  Id        int IDENTITY(1,1) NOT NULL CONSTRAINT PK_Relation PRIMARY KEY,
  AreaA     nvarchar(40)  NOT NULL,
  ItemA     int           NOT NULL,
  AreaB     nvarchar(40)  NOT NULL,
  ItemB     int           NOT NULL,
  Note      nvarchar(255) NULL,
  Username  nvarchar(64)  NOT NULL,
  At        datetime2(0)  NOT NULL CONSTRAINT DF_Relation_At DEFAULT SYSUTCDATETIME(),
  CONSTRAINT UQ_Relation UNIQUE (AreaA, ItemA, AreaB, ItemB),
  CONSTRAINT CK_Relation_Distinct CHECK (NOT (AreaA = AreaB AND ItemA = ItemB))
);

CREATE INDEX IX_Relation_B ON cmdb.Relation (AreaB, ItemB);
