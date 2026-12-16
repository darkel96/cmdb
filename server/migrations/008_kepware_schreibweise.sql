-- 008: Schreibweise „KEPWARE“ statt „KEPware“ im Typ der KEPWARE-Lizenzen (nur Schema cmdb, Tabellenname bleibt).
-- Bestehende Zeilen und der Standardwert für neue Zeilen. dbo bleibt unverändert.

UPDATE cmdb.KEPware SET Typ = N'KEPWARE' WHERE Typ COLLATE Latin1_General_CS_AS = N'KEPware';

ALTER TABLE cmdb.KEPware DROP CONSTRAINT DF_KEPware_Typ;
ALTER TABLE cmdb.KEPware ADD CONSTRAINT DF_KEPware_Typ DEFAULT N'KEPWARE' FOR Typ;
