/**
 * Basit SQLite katmanı: kullanıcı, kategori, şablon ve doküman kayıtlarını saklar.
 */
const path = require('path');
const Database = require('better-sqlite3');

const dbPath = path.join(__dirname, 'ocrvision.db');
const db = new Database(dbPath);

db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

let defaultUserId = null;

const ISODate = () => new Date().toISOString();

const createTables = () => {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT UNIQUE,
      password_hash TEXT,
      display_name TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS categories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      description TEXT,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS templates (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER,
      category_id INTEGER NOT NULL,
      name TEXT NOT NULL,
      description TEXT,
      version INTEGER DEFAULT 1,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id),
      FOREIGN KEY (category_id) REFERENCES categories(id)
    );

    CREATE TABLE IF NOT EXISTS template_fields (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      template_id INTEGER NOT NULL,
      label TEXT NOT NULL,
      key TEXT NOT NULL,
      data_type TEXT NOT NULL DEFAULT 'text',
      x REAL NOT NULL,
      y REAL NOT NULL,
      width REAL NOT NULL,
      height REAL NOT NULL,
      required INTEGER DEFAULT 0,
      category_id INTEGER,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (template_id) REFERENCES templates(id) ON DELETE CASCADE,
      FOREIGN KEY (category_id) REFERENCES categories(id)
    );

    CREATE TABLE IF NOT EXISTS documents (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      template_id INTEGER,
      user_id INTEGER,
      category_id INTEGER,
      filename TEXT,
      original_name TEXT,
      mime_type TEXT,
      size INTEGER,
      status TEXT DEFAULT 'uploaded',
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      processed_at TEXT,
      FOREIGN KEY (template_id) REFERENCES templates(id),
      FOREIGN KEY (user_id) REFERENCES users(id),
      FOREIGN KEY (category_id) REFERENCES categories(id)
    );

    CREATE TABLE IF NOT EXISTS document_values (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      document_id INTEGER NOT NULL,
      field_id INTEGER NOT NULL,
      value TEXT,
      confidence REAL,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (document_id) REFERENCES documents(id) ON DELETE CASCADE,
      FOREIGN KEY (field_id) REFERENCES template_fields(id) ON DELETE CASCADE
    );
  `);
};

const ensureDefaultUser = () => {
  const existing = db.prepare('SELECT id FROM users WHERE email = ?').get('demo@ocrvision.local');
  if (existing) {
    return existing.id;
  }
  const result = db.prepare(
    `INSERT INTO users (email, password_hash, display_name)
     VALUES (@email, @passwordHash, @displayName)`
  ).run({
    email: 'demo@ocrvision.local',
    passwordHash: null,
    displayName: 'Demo Kullanıcısı'
  });
  return result.lastInsertRowid;
};

const seedCategories = () => {
  const defaults = [
    { name: 'Fiş', description: 'Market ve POS fişleri' },
    { name: 'Fatura', description: 'KDV ve ticari faturalar' },
    { name: 'Slip', description: 'POS slipleri' },
    { name: 'Ekstre', description: 'Banka ekstreleri' }
  ];
  const selectStmt = db.prepare('SELECT id FROM categories WHERE name = ?');
  const insertStmt = db.prepare('INSERT INTO categories (name, description) VALUES (?, ?)');
  defaults.forEach((cat) => {
    const exists = selectStmt.get(cat.name);
    if (!exists) {
      insertStmt.run(cat.name, cat.description);
    }
  });
};

const initDatabase = () => {
  createTables();
  defaultUserId = ensureDefaultUser();
  seedCategories();
  return defaultUserId;
};

const normalizeField = (field) => {
  if (!field) return null;
  const box = field.boundingBox || field.box || field;
  return {
    label: String(field.label || field.name || '').trim(),
    key: String(field.key || field.slug || (field.label || '')).trim().toLowerCase().replace(/\s+/g, '_'),
    dataType: String(field.dataType || field.type || 'text').trim(),
    required: Boolean(field.required),
    x: Number(box.x ?? 0),
    y: Number(box.y ?? 0),
    width: Number(box.width ?? box.w ?? 0),
    height: Number(box.height ?? box.h ?? 0),
    categoryId: field.categoryId ? Number(field.categoryId) : null
  };
};

const listCategories = () => db.prepare(`
  SELECT id, name, description, created_at AS createdAt
  FROM categories
  ORDER BY name ASC
`).all();

const createCategory = ({ name, description }) => {
  const trimmed = String(name || '').trim();
  if (!trimmed) {
    throw new Error('Kategori adı zorunludur.');
  }
  const result = db.prepare(`
    INSERT INTO categories (name, description)
    VALUES (?, ?)
  `).run(trimmed, description || null);
  return {
    id: result.lastInsertRowid,
    name: trimmed,
    description: description || null
  };
};

const getTemplateById = (id) => {
  const template = db.prepare(`
    SELECT t.*, c.name AS categoryName
    FROM templates t
    LEFT JOIN categories c ON c.id = t.category_id
    WHERE t.id = ?
  `).get(id);
  if (!template) {
    return null;
  }
  const fields = db.prepare(`
    SELECT f.*, c.name AS categoryName
    FROM template_fields f
    LEFT JOIN categories c ON c.id = f.category_id
    WHERE f.template_id = ?
    ORDER BY f.id ASC
  `).all(id);
  return {
    ...template,
    fields
  };
};

const listTemplates = ({ categoryId } = {}) => {
  let query = `
    SELECT t.*, c.name AS categoryName
    FROM templates t
    LEFT JOIN categories c ON c.id = t.category_id
  `;
  const params = [];
  if (categoryId) {
    query += ' WHERE t.category_id = ?';
    params.push(Number(categoryId));
  }
  query += ' ORDER BY t.updated_at DESC';
  const templates = db.prepare(query).all(...params);
  if (!templates.length) {
    return [];
  }
  const fieldsStmt = db.prepare(`
    SELECT f.*, c.name AS categoryName
    FROM template_fields f
    LEFT JOIN categories c ON c.id = f.category_id
    WHERE f.template_id = ?
    ORDER BY f.id ASC
  `);
  return templates.map((tpl) => ({
    ...tpl,
    fields: fieldsStmt.all(tpl.id)
  }));
};

const createTemplate = ({ name, description, categoryId, userId, fields = [] }) => {
  const trimmed = String(name || '').trim();
  if (!trimmed) {
    throw new Error('Şablon adı zorunludur.');
  }
  if (!categoryId) {
    throw new Error('Şablon için kategori seçilmelidir.');
  }
  const normalizedFields = fields
    .map(normalizeField)
    .filter((field) => field && field.label && field.width >= 0 && field.height >= 0);
  if (!normalizedFields.length) {
    throw new Error('En az bir şablon alanı göndermelisiniz.');
  }
  const tx = db.transaction(() => {
    const now = ISODate();
    const result = db.prepare(`
      INSERT INTO templates (user_id, category_id, name, description, created_at, updated_at)
      VALUES (@userId, @categoryId, @name, @description, @createdAt, @updatedAt)
    `).run({
      userId: userId || defaultUserId,
      categoryId,
      name: trimmed,
      description: description || null,
      createdAt: now,
      updatedAt: now
    });
    const templateId = result.lastInsertRowid;
    const insertField = db.prepare(`
      INSERT INTO template_fields
      (template_id, label, key, data_type, x, y, width, height, required, category_id, created_at)
      VALUES (@templateId, @label, @key, @dataType, @x, @y, @width, @height, @required, @categoryId, @createdAt)
    `);
    normalizedFields.forEach((field) => {
      insertField.run({
        templateId,
        label: field.label,
        key: field.key,
        dataType: field.dataType,
        x: field.x,
        y: field.y,
        width: field.width,
        height: field.height,
        required: field.required ? 1 : 0,
        categoryId: field.categoryId || categoryId,
        createdAt: now
      });
    });
    return templateId;
  });
  const templateId = tx();
  return getTemplateById(templateId);
};

const updateTemplateName = (id, name) => {
  const templateId = Number(id);
  const trimmed = String(name || '').trim();
  if (!templateId) {
    throw new Error('Geçerli bir şablon IDsi gereklidir.');
  }
  if (!trimmed) {
    throw new Error('Şablon adı zorunludur.');
  }
  const result = db.prepare(`
    UPDATE templates
    SET name = ?, updated_at = ?
    WHERE id = ?
  `).run(trimmed, ISODate(), templateId);
  if (!result.changes) {
    return null;
  }
  return getTemplateById(templateId);
};
const updateTemplateFields = (templateId, fields) => {
  const tx = db.transaction(() => {
    const template = db.prepare('SELECT id, category_id FROM templates WHERE id = ?').get(templateId);
    if (!template) {
      throw new Error('Şablon bulunamadı.');
    }

    const existingFields = db.prepare('SELECT id FROM template_fields WHERE template_id = ?').all(templateId);
    const existingFieldIds = new Set(existingFields.map(f => f.id));
    const incomingFieldIds = new Set();

    const fieldsToAdd = [];

    fields.forEach(field => {
      if (field.id) {
        const id = Number(field.id);
        if (existingFieldIds.has(id)) {
          incomingFieldIds.add(id);
        } else {
          fieldsToAdd.push(field);
        }
      } else {
        fieldsToAdd.push(field);
      }
    });

    const fieldsToDelete = [...existingFieldIds].filter(id => !incomingFieldIds.has(id));

    if (fieldsToDelete.length > 0) {
      const deleteStmt = db.prepare('DELETE FROM template_fields WHERE id = ?');
      fieldsToDelete.forEach(id => deleteStmt.run(id));
    }

    if (fieldsToAdd.length > 0) {
      const normalizedFields = fieldsToAdd.map(normalizeField).filter(f => f && f.label);
      const insertField = db.prepare(`
        INSERT INTO template_fields
        (template_id, label, key, data_type, x, y, width, height, required, category_id, created_at)
        VALUES (@templateId, @label, @key, @dataType, @x, @y, @width, @height, @required, @categoryId, @createdAt)
      `);
      const now = ISODate();
      normalizedFields.forEach((field) => {
        insertField.run({
          templateId, ...field, required: field.required ? 1 : 0, categoryId: field.categoryId || template.category_id, createdAt: now
        });
      });
    }

    if (fieldsToAdd.length > 0 || fieldsToDelete.length > 0) {
      db.prepare('UPDATE templates SET updated_at = ? WHERE id = ?').run(ISODate(), templateId);
    }

    return templateId;
  });

  const id = tx();
  return getTemplateById(id);
};

const createDocumentEntry = ({
  templateId,
  categoryId,
  userId,
  filename,
  originalName,
  mimeType,
  size,
  status = 'uploaded'
}) => {
  const now = ISODate();
  const result = db.prepare(`
    INSERT INTO documents
    (template_id, category_id, user_id, filename, original_name, mime_type, size, status, created_at)
    VALUES (@templateId, @categoryId, @userId, @filename, @originalName, @mimeType, @size, @status, @createdAt)
  `).run({
    templateId: templateId || null,
    categoryId: categoryId || null,
    userId: userId || defaultUserId,
    filename,
    originalName,
    mimeType,
    size,
    status,
    createdAt: now
  });
  return getDocumentById(result.lastInsertRowid);
};

const listDocuments = ({ templateId } = {}) => {
  let query = `
    SELECT d.*, t.name AS templateName, c.name AS categoryName
    FROM documents d
    LEFT JOIN templates t ON t.id = d.template_id
    LEFT JOIN categories c ON c.id = d.category_id
  `;
  const params = [];
  if (templateId) {
    query += ' WHERE d.template_id = ?';
    params.push(Number(templateId));
  }
  query += ' ORDER BY d.created_at DESC';
  return db.prepare(query).all(...params);
};

const getDocumentById = (id) => {
  const doc = db.prepare(`
    SELECT d.*, t.name AS templateName, c.name AS categoryName
    FROM documents d
    LEFT JOIN templates t ON t.id = d.template_id
    LEFT JOIN categories c ON c.id = d.category_id
    WHERE d.id = ?
  `).get(id);
  if (!doc) {
    return null;
  }
  const values = db.prepare(`
    SELECT dv.*, tf.label, tf.key
    FROM document_values dv
    LEFT JOIN template_fields tf ON tf.id = dv.field_id
    WHERE dv.document_id = ?
    ORDER BY dv.id ASC
  `).all(id);
  return {
    ...doc,
    values
  };
};

const saveDocumentValues = (documentId, values = []) => {
  if (!documentId || !Array.isArray(values) || !values.length) {
    return getDocumentById(documentId);
  }
  const insert = db.prepare(`
    INSERT INTO document_values (document_id, field_id, value, confidence, created_at)
    VALUES (@documentId, @fieldId, @value, @confidence, @createdAt)
  `);
  const tx = db.transaction(() => {
    values.forEach((valueRow) => {
      if (!valueRow || !valueRow.fieldId) return;
      insert.run({
        documentId,
        fieldId: valueRow.fieldId,
        value: valueRow.value ?? null,
        confidence: valueRow.confidence ?? null,
        createdAt: ISODate()
      });
    });
  });
  tx();
  return getDocumentById(documentId);
};

const deleteTemplateField = (fieldId) => {
  if (!fieldId) {
    throw new Error('Geçerli bir alan IDsi gereklidir.');
  }
  const result = db.prepare('DELETE FROM template_fields WHERE id = ?').run(fieldId);
  return result.changes > 0;
};


const deleteTemplate = (id) => {
  if (!id) {
    throw new Error('Geçerli bir şablon IDsi gereklidir.');
  }
  const result = db.prepare('DELETE FROM templates WHERE id = ?').run(id);
  return result.changes > 0;
};

module.exports = {
  db,
  initDatabase,
  listCategories,
  createCategory,
  listTemplates,
  getTemplateById,
  createTemplate,
  updateTemplateName,
  updateTemplateFields,
  deleteTemplate,
  deleteTemplateField,
  createDocumentEntry,
  listDocuments,
  getDocumentById,
  saveDocumentValues,
  get defaultUserId() {
    return defaultUserId;
  }
};
