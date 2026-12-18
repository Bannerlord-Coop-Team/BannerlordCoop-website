// Pinned copy of Coop deploy/managed-config-catalog.v2.json at sourceCommit, as TS because edge functions bundle only TS.
// my-servers/files.test.ts checks its digest against the paired fixture.
export const advancedStartCatalog = {
  schemaVersion: 2,
  sourceCommit: "fae874cb2d4272fe7598b425d35c05eef4c660d2",
  options: [
    {"group": "advancedStart", "key": "enabled", "type": "boolean", "label": "Offer advanced starting options", "availableSince": "0.1.10", "default": true},
    {"group": "advancedStart", "key": "default", "type": "boolean", "label": "Offer the default start", "availableSince": "0.1.10", "default": true},
    {"group": "advancedStart", "key": "outlaw", "type": "boolean", "label": "Offer the outlaw start", "availableSince": "0.1.10", "default": true},
    {"group": "advancedStart", "key": "beggar", "type": "boolean", "label": "Offer the beggar start", "availableSince": "0.1.10", "default": true},
    {"group": "advancedStart", "key": "trader", "type": "boolean", "label": "Offer the trader start", "availableSince": "0.1.10", "default": true},
    {"group": "advancedStart", "key": "mercenary", "type": "boolean", "label": "Offer the mercenary start", "availableSince": "0.1.10", "default": true},
    {"group": "advancedStart", "key": "vassal", "type": "boolean", "label": "Offer the vassal start", "availableSince": "0.1.10", "default": true},
    {"group": "advancedStart", "key": "king", "type": "boolean", "label": "Offer the king start", "availableSince": "0.1.10", "default": true},
    {"group": "advancedStart", "key": "fleetAdmiral", "type": "boolean", "label": "Offer the fleet admiral start (War Sails)", "availableSince": "0.1.10", "default": true},
    {"group": "advancedStart", "key": "merchantVenturer", "type": "boolean", "label": "Offer the merchant venturer start (War Sails)", "availableSince": "0.1.10", "default": true},
    {"group": "advancedStart", "key": "personalShip", "type": "boolean", "label": "Offer a personal ship (War Sails)", "availableSince": "0.1.10", "default": true},
    {"group": "advancedStart", "key": "maxSiblings", "type": "integer", "label": "Maximum siblings", "availableSince": "0.1.10", "min": 0, "max": 10, "default": 3},
  ],
} as const;
