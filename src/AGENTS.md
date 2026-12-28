# src

- Lost logins get a plain German notice (useLostLoginNotice, phRequireLogin); never sign users out there.- Die fünf Arbeitsbereiche filtern nur die Anzeige des bestehenden Menüs (lib/start/areas.ts ist die einzige Zuordnung, jede neue Hauptgruppe braucht dort einen Eintrag); Zugriff bleibt bei Routen-Guards und RLS, damit die Bereichswahl nie Rechte vergibt oder entzieht.
