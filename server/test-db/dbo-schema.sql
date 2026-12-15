-- Leere Test-Datenbank für die Integrationstests (npm run test:db, siehe docs/server.md › Integrationstests).
--
-- Legt genau die dbo-Tabellen und -Spalten an, die der Dienst liest oder schreibt (server/src/db.ts,
-- src/lib/areas.ts, src/lib/stammdaten.ts, server/src/customerLinks.ts), mit Typen, Längen, NULL-Fähigkeit,
-- IDENTITY und Primärschlüsseln aus dem Schema-Export docs/schema/columns.csv und indexes.csv (Stand 28.10.2026).
-- Ergänzt: dbo.Oracle_manuell.NTP (vom DBA am 13.11.2026 angelegt, nach dem Export). Ohne Views, Prozeduren und
-- Tabellen, die der Dienst nicht anfasst. Dazu das leere Schema cmdb (im Betrieb vom DBA angelegt); dessen Tabellen
-- legen die Migrationen an (server/migrations).
--
-- Testzeilen: nur erfundene Werte. Die GAPTEQ-Bereiche haben wie im Betrieb vorab angelegte Leerzeilen (nur ID, EOL
-- teils „Nein“), hier je 20 statt 1001, mit erfundenen Nummernkreisen. Ein Lauf = ein Batch ohne GO.
--
-- Nur für eine eigene, leere Datenbank, deren Name mit cmdb_test beginnt; nie gegen die Betriebsdatenbank.

IF DB_NAME() NOT LIKE N'cmdb[_]test%'
BEGIN
  RAISERROR (N'dbo-schema.sql nur in einer Test-Datenbank (Name beginnt mit cmdb_test) einspielen.', 16, 1);
  RETURN;
END;
IF OBJECT_ID(N'dbo.DS_Kunden') IS NOT NULL
BEGIN
  RAISERROR (N'Die Test-Datenbank ist nicht leer.', 16, 1);
  RETURN;
END;

EXEC (N'CREATE SCHEMA cmdb');

-- Kunden

CREATE TABLE dbo.[DS_Kunden] (
  [ExportId] int IDENTITY(1,1) NOT NULL,
  [Kunde] nvarchar(255) NOT NULL,
  [Land] nvarchar(max) NULL,
  [Stadt] nvarchar(50) NULL,
  [PLZ] nvarchar(255) NULL,
  [Adresse] nvarchar(255) NULL,
  [E-Mail] nvarchar(255) NULL,
  CONSTRAINT [PK_DS_Kunden] PRIMARY KEY CLUSTERED ([ExportId])
);

-- Bereiche (GAPTEQ, vorab angelegte Leerzeilen; Oracle-ESL mit IDENTITY)

CREATE TABLE dbo.[Server_manuell] (
  [ID] int NOT NULL,
  [Typ] varchar(255) NULL,
  [Firma] varchar(255) NULL,
  [Bestellnummer] varchar(255) NULL,
  [Lieferant] varchar(255) NULL,
  [Hersteller] varchar(255) NULL,
  [Modell] varchar(255) NULL,
  [Servertyp] varchar(255) NULL,
  [Servicetag] varchar(255) NULL,
  [Wartungstyp] varchar(255) NULL,
  [Support_bis] date NULL,
  [Besonderheiten] varchar(255) NULL,
  [Lieferdatum] date NULL,
  [EOL] varchar(255) NULL,
  [Status] varchar(255) NULL,
  CONSTRAINT [PK_Server_manuell] PRIMARY KEY CLUSTERED ([ID])
);

CREATE TABLE dbo.[Switche_manuell] (
  [ID] int NOT NULL,
  [Typ] varchar(255) NULL,
  [Firma] varchar(255) NULL,
  [Bestellnummer] varchar(255) NULL,
  [Lieferant] varchar(255) NULL,
  [Hersteller] varchar(255) NULL,
  [Modell] varchar(255) NULL,
  [Servicetag] varchar(255) NULL,
  [LWL_Typ] varchar(255) NULL,
  [Support_bis] date NULL,
  [Besonderheiten] varchar(255) NULL,
  [EOL] varchar(50) NULL,
  [Status] varchar(255) NULL,
  CONSTRAINT [PK_Switche_manuell] PRIMARY KEY CLUSTERED ([ID])
);

CREATE TABLE dbo.[MDE_manuell] (
  [ID] int NOT NULL,
  [Typ] varchar(255) NULL,
  [Firma] varchar(255) NULL,
  [Bestellnummer] varchar(255) NULL,
  [Lieferant] varchar(255) NULL,
  [Hersteller] varchar(255) NULL,
  [Seriennummer] varchar(255) NULL,
  [Support_bis] date NULL,
  [Besonderheiten] varchar(255) NULL,
  CONSTRAINT [PK_MDE_manuell] PRIMARY KEY CLUSTERED ([ID])
);

CREATE TABLE dbo.[Storage_manuell] (
  [ID] int NOT NULL,
  [Typ] varchar(255) NULL,
  [Firma] varchar(255) NULL,
  [Bestellnummer] varchar(255) NULL,
  [Lieferant] varchar(255) NULL,
  [Hersteller] varchar(255) NULL,
  [Modell] varchar(255) NULL,
  [Servicetag] varchar(255) NULL,
  [RAID] varchar(255) NULL,
  [Festplatten_Typ] varchar(255) NULL,
  [Anzahl_Festplatten] varchar(255) NULL,
  [IP_Adresse] varchar(255) NULL,
  [Subnetz] varchar(255) NULL,
  [Gateway] varchar(255) NULL,
  [Wartungstyp] varchar(255) NULL,
  [Support_bis] date NULL,
  [Besonderheiten] varchar(255) NULL,
  [EOL] varchar(50) NULL,
  [Status] nvarchar(50) NULL,
  CONSTRAINT [PK_Storage_manuell] PRIMARY KEY CLUSTERED ([ID])
);

CREATE TABLE dbo.[Client_manuell] (
  [ID] int NOT NULL,
  [Typ] varchar(255) NULL,
  [Firma] varchar(255) NULL,
  [Bestellnummer] varchar(255) NULL,
  [Lieferant] varchar(255) NULL,
  [Hersteller] varchar(255) NULL,
  [Servicetag] varchar(255) NULL,
  [Monitor] varchar(255) NULL,
  [Besonderheiten] varchar(255) NULL,
  CONSTRAINT [PK_Client_manuell] PRIMARY KEY CLUSTERED ([ID])
);

CREATE TABLE dbo.[Oracle_manuell] (
  [ID] int NOT NULL,
  [Typ] varchar(255) NULL,
  [Firma] varchar(255) NULL,
  [DB_Typ] varchar(255) NULL,
  [DB_Version] varchar(255) NULL,
  [LinuxOS_WinOS] varchar(255) NULL,
  [Zeichensatz] varchar(255) NULL,
  [SGA] varchar(255) NULL,
  [PGA] varchar(255) NULL,
  [RMAN_Copy_Job] varchar(255) NULL,
  [RMAN_Copy_Job_Pfad] varchar(255) NULL,
  [RMAN_Copy_Job_Username] varchar(255) NULL,
  [RMAN_Copy_Job_PW] varchar(255) NULL,
  [DNS_Server] varchar(255) NULL,
  [IP_Adresse] varchar(255) NULL,
  [Gateway] varchar(255) NULL,
  [Software_Pflegevertrag] varchar(255) NULL,
  [Software_pflegevertragsende] date NULL,
  [IT_Servicevertrag] varchar(255) NULL,
  [IT_Servicevertragsende] date NULL,
  [Besonderheiten] varchar(255) NULL,
  [Hostname] varchar(255) NULL,
  [NTP] varchar(255) NULL,  -- vom DBA ergänzt (13.11.2026), nicht im Schema-Export
  CONSTRAINT [PK_Oracle_manuell] PRIMARY KEY CLUSTERED ([ID])
);

CREATE TABLE dbo.[Windowssysteme_manuell] (
  [ID] int NOT NULL,
  [Typ] varchar(255) NULL,
  [Firma] nchar(255) NULL,
  [Funktion] varchar(255) NULL,
  [Hostname] varchar(255) NULL,
  [IP] varchar(255) NULL,
  [Subnetz] varchar(255) NULL,
  [Gateway] varchar(255) NULL,
  [OS] varchar(255) NULL,
  [WinCC] varchar(255) NULL,
  [Hardware] varchar(255) NULL,
  [Bereitgestellt] varchar(255) NULL,
  [EOL] varchar(255) NULL,
  [Besonderheiten] varchar(255) NULL,
  [Support_bis] date NULL,
  [Status] nvarchar(50) NULL,
  CONSTRAINT [PK_Windowssysteme_manuell] PRIMARY KEY CLUSTERED ([ID])
);

CREATE TABLE dbo.[VMware_manuell] (
  [ID] int NOT NULL,
  [Typ] varchar(255) NULL,
  [Firma] varchar(255) NULL,
  [Bestellnummer] varchar(255) NULL,
  [Lieferant] varchar(255) NULL,
  [Lizenznehmer] varchar(255) NULL,
  [Lizenztyp] varchar(255) NULL,
  [Lizenz] varchar(255) NULL,
  [Support_bis] date NULL,
  [Besonderheiten] varchar(255) NULL,
  [EOL] varchar(50) NULL,
  [Status] nvarchar(50) NULL,
  CONSTRAINT [PK_VMware_manuell] PRIMARY KEY CLUSTERED ([ID])
);

CREATE TABLE dbo.[VEEAM_manuell] (
  [ID] int NOT NULL,
  [Typ] varchar(255) NULL,
  [Firma] varchar(255) NULL,
  [Bestellnummer] varchar(255) NULL,
  [Lieferant] varchar(255) NULL,
  [Lizenznehmer] varchar(255) NULL,
  [Lizenztyp] varchar(255) NULL,
  [Lizenz] varchar(255) NULL,
  [Support_bis] date NULL,
  [Besonderheiten] varchar(255) NULL,
  [EOL] varchar(50) NULL,
  [Status] nvarchar(50) NULL,
  CONSTRAINT [PK_VEEAM_manuell] PRIMARY KEY CLUSTERED ([ID])
);

CREATE TABLE dbo.[TSPLUS_manuell] (
  [ID] int NOT NULL,
  [Typ] varchar(255) NULL,
  [Firma] varchar(255) NULL,
  [Bestellnummer] varchar(255) NULL,
  [Lieferant] varchar(255) NULL,
  [Lizenztyp] varchar(255) NULL,
  [Lizenz] varchar(255) NULL,
  [Anzahl_Lizenzen] varchar(255) NULL,
  [Support_bis] date NULL,
  [Besonderheiten] varchar(255) NULL,
  [EOL] varchar(50) NULL,
  [Status] nvarchar(50) NULL,
  CONSTRAINT [PK_TSPLUS_manuell] PRIMARY KEY CLUSTERED ([ID])
);

CREATE TABLE dbo.[PRTG_manuell] (
  [ID] int NOT NULL,
  [Typ] varchar(255) NULL,
  [Firma] varchar(255) NULL,
  [Bestellnummer] varchar(255) NULL,
  [Lieferant] varchar(255) NULL,
  [Anzahl_Sensoren] varchar(255) NULL,
  [Support_bis] date NULL,
  [Besonderheiten] varchar(255) NULL,
  [Lieferdatum] date NULL,
  [EOL] varchar(255) NULL,
  [Status] nvarchar(50) NULL,
  CONSTRAINT [PK_PRTG_manuell] PRIMARY KEY CLUSTERED ([ID])
);

CREATE TABLE dbo.[Lizenzen_manuell] (
  [ID] int NOT NULL,
  [Typ] varchar(255) NULL,
  [Firma] varchar(255) NULL,
  [Bestellnummer] varchar(255) NULL,
  [Lieferant] varchar(255) NULL,
  [Lizenznehmer] varchar(255) NULL,
  [Lizenztyp] varchar(255) NULL,
  [Lizenz] varchar(255) NULL,
  [Support_bis] date NULL,
  [Besonderheiten] varchar(255) NULL,
  CONSTRAINT [PK_Lizenzen_manuell] PRIMARY KEY CLUSTERED ([ID])
);

CREATE TABLE dbo.[Vertragsdaten] (
  [ID] int IDENTITY(1,1) NOT NULL,
  [Kunde] varchar(255) NULL,
  [SAP Projektnummer] varchar(255) NULL,
  [Oracle Rahmenvertrag] varchar(255) NULL,
  [Oracle Ende Projektsupport] date NULL,
  [Oracle Lizenzmeldung] varchar(255) NULL,
  [Oracle Lizenzmeldung Datum] date NULL,
  [CSI-Nummer] varchar(255) NULL,
  [Oracle Supportvertrag] varchar(255) NULL,
  [Oracle Supportvertrag Status] varchar(255) NULL,
  [Oracle Supportvertrag Laufzeit] date NULL,
  [Kunde Hotlinevertrag Status] varchar(255) NULL,
  [Kunde Hotlinevertrag Laufzeit] date NULL,
  [Kunde Hotlinevertrag SAP Auftragsnummer] varchar(255) NULL,
  [GoLive Datum] date NULL,
  [Kosten gebucht Datum] date NULL,
  [Oracle System] varchar(255) NULL
);

-- Dokumente und PMS-Module

CREATE TABLE dbo.[Anhang] (
  [ID] int IDENTITY(1,1) NOT NULL,
  [Vertrag_ID] int NULL,
  [Anhang_Typ] int NULL,
  [Filename] varchar(255) NULL,
  [Data] varbinary(max) NULL,
  [Typ] varchar(255) NULL,
  [Firma] varchar(255) NULL,
  [FirmenID] int NULL,
  [GUID] varchar(255) NULL,
  CONSTRAINT [PK_Anhang] PRIMARY KEY CLUSTERED ([ID])
);

CREATE TABLE dbo.[PMS_Module] (
  [PMS_Module_ID] int IDENTITY(1,1) NOT NULL,
  [ID] int NOT NULL,
  [PMS-Modul] varchar(255) NOT NULL,
  [PMS-Listenpreis] decimal(10,2) NULL,
  [Oracle-Lizenzkosten] decimal(10,2) NULL,
  [Oracle-Wartungskosten] decimal(10,2) NULL
);

CREATE TABLE dbo.[PMS_Module_Stammdaten] (
  [PMS-Modul] varchar(255) NOT NULL,
  [PMS-Listenpreis] decimal(10,2) NULL,
  [Oracle-Lizenzkosten] decimal(10,2) NULL,
  [Oracle-Wartungskosten] decimal(10,2) NULL
);

-- Weitere Tabellen mit Kundennamen (server/src/customerLinks.ts)

CREATE TABLE dbo.[IT_Service_manuell] (
  [ID] int NOT NULL,
  [Typ] varchar(255) NULL,
  [Firma] varchar(255) NULL,
  [Start] date NULL,
  [Ende] date NULL,
  CONSTRAINT [PK_IT_Service_manuell] PRIMARY KEY CLUSTERED ([ID])
);

CREATE TABLE dbo.[Servicevertrag_manuell] (
  [Typ_1] varchar(255) NOT NULL,
  [Typ_2] varchar(255) NOT NULL,
  [Firma] varchar(255) NOT NULL,
  [Start_IT] date NULL,
  [Ende_IT] date NULL,
  [Start_Software] date NULL,
  [Ende_Software] date NULL,
  CONSTRAINT [PK_Servicevertrag_manuell] PRIMARY KEY CLUSTERED ([Firma], [Typ_1], [Typ_2])
);

CREATE TABLE dbo.[Vertraege] (
  [VertragsID] int NOT NULL,
  [Firma] nvarchar(255) NULL,
  [Vertragsnummer] varchar(50) NULL,
  [Vertragsart] varchar(100) NULL,
  [Vertragsbeginn] date NULL,
  [Vertragsende] date NULL,
  [Vertragspartner] varchar(200) NULL,
  [Vertragswert] decimal(10,2) NULL,
  [Vertragsstatus] varchar(50) NULL,
  CONSTRAINT [PK_Vertraege] PRIMARY KEY CLUSTERED ([VertragsID])
);

CREATE TABLE dbo.[Anhang_Ticket] (
  [GUID] varchar(255) NULL,
  [Filename] varchar(255) NULL,
  [Data] varbinary(max) NULL,
  [Typ] varchar(50) NULL,
  [Firma] varchar(100) NULL,
  [Ticket_ID] int NOT NULL,
  [ID] int IDENTITY(1,1) NOT NULL,
  CONSTRAINT [PK_Anhang_Ticket] PRIMARY KEY CLUSTERED ([ID])
);

CREATE TABLE dbo.[Firmenkontakte] (
  [KontaktID] int IDENTITY(1,1) NOT NULL,
  [Firmenname] nvarchar(100) NULL,
  [Ansprechpartner] nvarchar(100) NULL,
  [Position] nvarchar(50) NULL,
  [Email] nvarchar(100) NULL,
  [Telefon] varchar(50) NULL,
  [Adresse] nvarchar(255) NULL,
  [FirmenID_Name] nvarchar(100) NULL,
  [Mobil] varchar(50) NULL,
  [Bemerkung] nvarchar(255) NULL,
  CONSTRAINT [PK_Firmenkontakte] PRIMARY KEY CLUSTERED ([KontaktID])
);

CREATE TABLE dbo.[FW_IT] (
  [Firma] varchar(255) NULL,
  [Computername] varchar(255) NOT NULL,
  [IP_Adresse] varchar(255) NULL,
  [Installierte_VPN] varchar(255) NULL,
  [OS_Version] varchar(255) NULL,
  [EOL] varchar(255) NULL,
  [Build] varchar(255) NULL,
  CONSTRAINT [PK_FW_IT] PRIMARY KEY CLUSTERED ([Computername])
);

CREATE TABLE dbo.[FW_SPS] (
  [Firma] varchar(255) NULL,
  [Computername] varchar(255) NOT NULL,
  [IP_Adresse] varchar(255) NULL,
  [Installierte_Siemenssoftware] varchar(255) NULL,
  [Installierte_VPN] varchar(255) NULL,
  [OS_Version] varchar(255) NULL,
  [Build] varchar(255) NULL,
  [EOL] varchar(255) NULL,
  CONSTRAINT [PK_FW_SPS] PRIMARY KEY CLUSTERED ([Computername])
);

CREATE TABLE dbo.[Linuxsysteme] (
  [ExportId] int IDENTITY(1,1) NOT NULL,
  [Firma] nvarchar(255) NOT NULL,
  [Betriebssystem] nvarchar(100) NULL,
  [Systemhersteller] nvarchar(255) NULL,
  [Systemproduktname] nvarchar(255) NULL,
  [Systemseriennummer] nvarchar(255) NULL,
  CONSTRAINT [PK_Linuxsysteme] PRIMARY KEY CLUSTERED ([ExportId])
);

CREATE TABLE dbo.[Oracle_DB] (
  [ExportId] int IDENTITY(1,1) NOT NULL,
  [Firma] nvarchar(255) NOT NULL,
  [Datenbank Beschreibung] nvarchar(201) NULL,
  CONSTRAINT [PK_Oracle_DB] PRIMARY KEY CLUSTERED ([ExportId])
);

CREATE TABLE dbo.[Server] (
  [ExportId] int IDENTITY(1,1) NOT NULL,
  [Firma] nvarchar(255) NOT NULL,
  [Servername] nvarchar(255) NOT NULL,
  [Betriebssystem] nvarchar(100) NULL,
  [BIOS Seriennummer] nvarchar(255) NULL,
  [Lizenzschlüssel] nvarchar(200) NULL,
  [Seriennummer] nvarchar(100) NULL,
  CONSTRAINT [PK_Server] PRIMARY KEY CLUSTERED ([ExportId])
);

CREATE TABLE dbo.[Ergebnis_Server_manuell] (
  [ID] int NOT NULL,
  [Firma] varchar(255) NULL,
  [Typ] varchar(255) NULL,
  [Bestellnummer] varchar(255) NULL,
  [Lieferant] varchar(255) NULL,
  [Hersteller] varchar(255) NULL,
  [Modell] varchar(255) NULL,
  [Servertyp] varchar(255) NULL,
  [Servicetag] varchar(255) NULL,
  [Wartungstyp] varchar(255) NULL,
  [Support_bis] date NULL,
  [Besonderheiten] varchar(255) NULL
);

CREATE TABLE dbo.[Ergebnis_Switche_manuell] (
  [ID] int NOT NULL,
  [Firma] varchar(255) NULL,
  [Typ] varchar(255) NULL,
  [Bestellnummer] varchar(255) NULL,
  [Lieferant] varchar(255) NULL,
  [Hersteller] varchar(255) NULL,
  [Modell] varchar(255) NULL,
  [Servertyp] varchar(1) NOT NULL,
  [Servicetag] varchar(255) NULL,
  [LWL_Typ] varchar(255) NULL,
  [Support_bis] date NULL,
  [Besonderheiten] varchar(255) NULL
);

CREATE TABLE dbo.[NeueZielTabelle] (
  [ID] int NULL,
  [Firma] varchar(255) NULL,
  [Typ] varchar(255) NULL,
  [Bestellnummer] varchar(255) NULL,
  [Lieferant] varchar(255) NULL,
  [Hersteller] varchar(255) NULL,
  [Modell] varchar(255) NULL,
  [Servertyp] varchar(255) NULL,
  [Servicetag] varchar(255) NULL,
  [Wartungstyp] varchar(255) NULL,
  [Support_bis] date NULL,
  [Besonderheiten] varchar(255) NULL,
  [LWL_Typ] varchar(255) NULL,
  [Seriennummer] varchar(255) NULL,
  [Lizenznehmer] varchar(255) NULL,
  [Lizenztyp] varchar(255) NULL,
  [Lizenz] varchar(255) NULL,
  [Anzahl_Lizenzen] int NULL,
  [Anzahl_Sensoren] int NULL,
  [RAID] varchar(255) NULL,
  [Festplatten_Typ] varchar(255) NULL,
  [Anzahl_Festplatten] int NULL,
  [IP_Adresse] varchar(255) NULL,
  [Subnetz] varchar(255) NULL,
  [Gateway] varchar(255) NULL,
  [DB_Typ] varchar(255) NULL,
  [DB_Version] varchar(255) NULL,
  [LinuxOS_WinOS] varchar(255) NULL,
  [Zeichensatz] varchar(255) NULL,
  [SGA] varchar(255) NULL,
  [PGA] varchar(255) NULL,
  [RMAN_Copy_Job] varchar(255) NULL,
  [RMAN_Copy_Job_Pfad] varchar(255) NULL,
  [RMAN_Copy_Job_Username] varchar(255) NULL,
  [RMAN_Copy_Job_PW] varchar(255) NULL,
  [DNS_Server] varchar(255) NULL,
  [Software_Pflegevertrag] varchar(255) NULL,
  [Software_pflegevertragsende] date NULL,
  [IT_Servicevertrag] varchar(255) NULL,
  [IT_Servicevertragsende] date NULL,
  [Monitor] varchar(255) NULL
);

CREATE TABLE dbo.[Zeiterfassung] (
  [ID] int IDENTITY(1,1) NOT NULL,
  [Kunde] varchar(255) NULL,
  [Datum] date NULL,
  [Arbeitsaufwand] varchar(255) NULL,
  [Ticketnummer] varchar(255) NULL,
  [ITSM_Nr] varchar(255) NULL,
  [SAP_Nr] varchar(255) NULL,
  [Ansprechpartner] varchar(255) NULL,
  [Bearbeiter] varchar(255) NULL,
  [Zeit in Stunden] float NULL,
  [Gebucht] varchar(255) NULL,
  CONSTRAINT [PK_Zeiterfassung] PRIMARY KEY CLUSTERED ([ID])
);

-- Auswahllisten (src/lib/stammdaten.ts, src/lib/areas.ts)

CREATE TABLE dbo.[DD_DB_Typ] (
  [DB_Typ] varchar(100) NULL
);

CREATE TABLE dbo.[DD_Hersteller] (
  [Hersteller] varchar(50) NULL
);

CREATE TABLE dbo.[DD_Lieferant] (
  [Lieferant] varchar(100) NULL
);

CREATE TABLE dbo.[DD_RAID] (
  [RAID] varchar(50) NULL
);

CREATE TABLE dbo.[DD_Servertyp] (
  [Servertyp] varchar(50) NULL
);

CREATE TABLE dbo.[DD_Vertragstyp] (
  [Vertragstyp] varchar(100) NULL
);

CREATE TABLE dbo.[DD_Zeichensatz] (
  [Zeichensatz] varchar(50) NULL
);

CREATE TABLE dbo.[DD_OracleVertragsdaten] (
  [Status] varchar(50) NULL
);

CREATE TABLE dbo.[DD_FW_Server_OS] (
  [Server_OS] varchar(255) NULL
);

CREATE TABLE dbo.[DD_Ja_Nein] (
  [Ja_Nein] varchar(50) NULL
);

CREATE TABLE dbo.[DD_Client_Monitor] (
  [Ja_Nein] varchar(10) NULL
);

-- ---------- Testzeilen (erfunden) ----------

-- Auswahllisten
INSERT INTO dbo.DD_Ja_Nein (Ja_Nein) VALUES ('Ja'), ('Nein');
INSERT INTO dbo.DD_Client_Monitor (Ja_Nein) VALUES ('Ja'), ('Nein');
INSERT INTO dbo.DD_Hersteller (Hersteller) VALUES ('Hersteller A'), ('Hersteller B');
INSERT INTO dbo.DD_Lieferant (Lieferant) VALUES ('Lieferant A'), ('Lieferant B');
INSERT INTO dbo.DD_Servertyp (Servertyp) VALUES ('Rack'), ('Tower');
INSERT INTO dbo.DD_Vertragstyp (Vertragstyp) VALUES ('Basis'), ('Premium');
INSERT INTO dbo.DD_RAID (RAID) VALUES ('RAID 1'), ('RAID 5');
INSERT INTO dbo.DD_DB_Typ (DB_Typ) VALUES ('DB-Typ A');
INSERT INTO dbo.DD_Zeichensatz (Zeichensatz) VALUES ('Zeichensatz A');
INSERT INTO dbo.DD_OracleVertragsdaten (Status) VALUES ('aktiv'), ('gekündigt');
INSERT INTO dbo.DD_FW_Server_OS (Server_OS) VALUES ('Server-OS 1'), ('Server-OS 2');

-- Kunden: 1 und 4 mit Systemen, 2 mit Oracle-ESL-Vertrag, 3 ohne Verweise
SET IDENTITY_INSERT dbo.DS_Kunden ON;
INSERT INTO dbo.DS_Kunden (ExportId, Kunde, Land, Stadt, PLZ, Adresse, [E-Mail]) VALUES
  (1, N'Alpha Lager GmbH', N'Deutschland', N'Musterstadt', N'12345', N'Musterweg 1', N'info@alpha.example'),
  (2, N'Beta Logistik AG', N'Österreich', N'Beispielort', NULL, NULL, NULL),
  (3, N'Gamma Test KG', N'Deutschland', N'Teststadt', NULL, NULL, NULL),
  (4, N'Delta Versand GmbH', N'Schweiz', N'Probedorf', N'9999', NULL, NULL);
SET IDENTITY_INSERT dbo.DS_Kunden OFF;

-- Vorab angelegte Leerzeilen wie in GAPTEQ (hier je 20)
DECLARE @n TABLE (n int NOT NULL PRIMARY KEY);
INSERT INTO @n (n) SELECT TOP (20) ROW_NUMBER() OVER (ORDER BY (SELECT NULL)) - 1 FROM sys.all_objects;

INSERT INTO dbo.Server_manuell (ID, EOL) SELECT 10000 + n, 'Nein' FROM @n;
INSERT INTO dbo.Switche_manuell (ID, EOL) SELECT 20000 + n, 'Nein' FROM @n;
INSERT INTO dbo.Storage_manuell (ID, EOL) SELECT 30000 + n, 'Nein' FROM @n;
INSERT INTO dbo.Client_manuell (ID) SELECT 40000 + n FROM @n;
INSERT INTO dbo.MDE_manuell (ID) SELECT 50000 + n FROM @n;
INSERT INTO dbo.Oracle_manuell (ID) SELECT 70000 + n FROM @n;
INSERT INTO dbo.PRTG_manuell (ID, EOL) SELECT 80000 + n, 'Nein' FROM @n;
INSERT INTO dbo.VEEAM_manuell (ID, EOL) SELECT 90000 + n, 'Nein' FROM @n;
INSERT INTO dbo.VMware_manuell (ID, EOL) SELECT 100000 + n, 'Nein' FROM @n;
INSERT INTO dbo.TSPLUS_manuell (ID, EOL) SELECT 110000 + n, 'Nein' FROM @n;
INSERT INTO dbo.Windowssysteme_manuell (ID) SELECT 120000 + n FROM @n;
INSERT INTO dbo.IT_Service_manuell (ID) SELECT 5000 + n FROM @n WHERE n < 5;
-- Lizenzen: nur zwei Zeilen, beide belegt (keine freie Zeile mehr)
INSERT INTO dbo.Lizenzen_manuell (ID) VALUES (60000), (60001);

-- Belegte Zeilen; Server 10002 bleibt als Lücke frei
UPDATE dbo.Server_manuell SET Typ = 'Server', Firma = 'Alpha Lager GmbH', Hersteller = 'Hersteller A', Modell = 'Modell S1',
  Servertyp = 'Rack', Support_bis = '2027-06-30' WHERE ID = 10000;
UPDATE dbo.Server_manuell SET Typ = 'Server', Firma = 'Delta Versand GmbH', Hersteller = 'Hersteller B', Modell = 'Modell S2' WHERE ID = 10001;
UPDATE dbo.Server_manuell SET Typ = 'Server', Firma = 'Alpha Lager GmbH', Hersteller = 'Hersteller A', Modell = 'Modell S3' WHERE ID = 10003;
UPDATE dbo.Switche_manuell SET Typ = 'Switch', Firma = 'Alpha Lager GmbH', Modell = 'Modell W1' WHERE ID = 20000;
-- Firma ist hier nchar (mit Leerzeichen aufgefüllt), Funktion füllt Migration 005 in cmdb.VmServertyp
UPDATE dbo.Windowssysteme_manuell SET Typ = 'Windows-System', Firma = N'Delta Versand GmbH', Funktion = 'Datenbankserver', Hostname = 'testhost-01' WHERE ID = 120000;
UPDATE dbo.Windowssysteme_manuell SET Typ = 'Windows-System', Firma = N'Alpha Lager GmbH', Funktion = 'Applikationsserver', Hostname = 'testhost-02' WHERE ID = 120001;
UPDATE dbo.Lizenzen_manuell SET Typ = 'Lizenz', Firma = 'Alpha Lager GmbH', Lizenznehmer = 'Delta Versand GmbH', Lizenztyp = 'Typ L', Lizenz = 'LIZ-0001' WHERE ID = 60000;
UPDATE dbo.Lizenzen_manuell SET Typ = 'Lizenz', Firma = 'Alpha Lager GmbH', Lizenznehmer = 'Delta Versand GmbH', Lizenztyp = 'Typ L', Lizenz = 'LIZ-0002' WHERE ID = 60001;
UPDATE dbo.Oracle_manuell SET Typ = 'Oracle', Firma = 'Alpha Lager GmbH', Hostname = 'testdb-01', RMAN_Copy_Job_PW = 'test-passwort' WHERE ID = 70000;

-- Oracle-ESL (IDENTITY): 900 mit PMS-Modul, 901 ohne
SET IDENTITY_INSERT dbo.Vertragsdaten ON;
INSERT INTO dbo.Vertragsdaten (ID, Kunde, [SAP Projektnummer], [Oracle Supportvertrag Status]) VALUES
  (900, 'Beta Logistik AG', 'P-0900', 'aktiv'),
  (901, 'Delta Versand GmbH', 'P-0901', 'aktiv');
SET IDENTITY_INSERT dbo.Vertragsdaten OFF;

INSERT INTO dbo.PMS_Module_Stammdaten ([PMS-Modul], [PMS-Listenpreis], [Oracle-Lizenzkosten], [Oracle-Wartungskosten]) VALUES
  ('Modul Lager', 1000.00, 200.00, 50.00),
  ('Modul Versand', 500.00, NULL, 25.50),
  ('Modul Ungenutzt', 10.00, 1.00, 1.00);
INSERT INTO dbo.PMS_Module (ID, [PMS-Modul], [PMS-Listenpreis], [Oracle-Lizenzkosten], [Oracle-Wartungskosten]) VALUES
  (900, 'Modul Lager', 1000.00, 200.00, 50.00);

-- Dokumente: eines an Server 10003, eines direkt am Kunden 4 (wie GAPTEQ: Vertrag_ID = FirmenID = Kunden-ID)
INSERT INTO dbo.Anhang (Vertrag_ID, FirmenID, Firma, Typ, Filename, Data) VALUES
  (10003, 1, 'Alpha Lager GmbH', 'Server', 'lieferschein-test.txt', 0x54455354),
  (4, 4, 'Delta Versand GmbH', 'Angebot', 'angebot-test.txt', 0x54455354);

INSERT INTO dbo.Firmenkontakte (Firmenname, Ansprechpartner, Email) VALUES
  (N'Delta Versand GmbH', N'Kontakt Test', N'kontakt@delta.example');
