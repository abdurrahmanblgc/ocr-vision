/**
 * NeuroSync OCR - Basit Node.js/Express sunucu
 * Amaç:
 *  - Statik dosyaları (HTML/CSS/JS, uploads) sunmak
 *  - Dosya yükleme (POST /upload), listeleme (GET /uploads/list) ve silme (DELETE /uploads/:filename)
 *  - (Yer tutucu) veri kaydetme ve şablon oluşturma uçları
 */
const express = require('express');
const path = require('path');
const fs = require('fs');
const multer = require('multer');
const {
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
  saveDocumentValues
} = require('./database');

const app = express();
const port = 3000;
const defaultUserId = initDatabase();

const parseId = (value) => {
  if (value === undefined || value === null || value === '') return null;
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
};

const parseFieldsPayload = (input) => {
  if (Array.isArray(input)) {
    return input;
  }
  if (typeof input === 'string') {
    try {
      const parsed = JSON.parse(input);
      return Array.isArray(parsed) ? parsed : [];
    } catch (_err) {
      return [];
    }
  }
  return [];
};

// İstek gövdelerini ayrıştırma (JSON ve urlencoded)
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Türkçe içerik dili başlığı
app.use((req, res, next) => {
  res.setHeader('Content-Language', 'tr');
  next();
});

// Statik dosyalar: Proje kökünden sunulur (anasayfa.html, assets, uploads vb.)
app.use(express.static(__dirname, {
  setHeaders: (res, filePath) => {
    if (filePath.endsWith('.html')) {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
    } else if (filePath.endsWith('.css')) {
      res.setHeader('Content-Type', 'text/css; charset=utf-8');
    } else if (filePath.endsWith('.js')) {
      res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
    }
  }
}));

// Kök sayfa: anasayfa.html
app.get('/', (req, res) => {
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.sendFile(path.join(__dirname, 'anasayfa.html'));
});

// Dosya yükleme için multer konfigürasyonu
const storage = multer.diskStorage({
  destination: function (req, file, cb) {
    cb(null, 'uploads/');
  },
  filename: function (req, file, cb) {
    cb(null, Date.now() + '-' + file.originalname);
  }
});

const upload = multer({ storage: storage });

// Basit uzantıdan MIME türü tahmini
const guessMimeType = (filename) => {
  if (!filename) return 'application/octet-stream';
  const ext = path.extname(filename).toLowerCase();
  switch (ext) {
    case '.pdf':
      return 'application/pdf';
    case '.png':
      return 'image/png';
    case '.jpg':
    case '.jpeg':
      return 'image/jpeg';
    case '.gif':
      return 'image/gif';
    case '.bmp':
      return 'image/bmp';
    case '.webp':
      return 'image/webp';
    default:
      return 'application/octet-stream';
  }
};

// Windows üzerinde dosyayı silerken kilitlenme durumlarına (EBUSY/EPERM) karşı basit tekrar denemesi
const unlinkWithRetry = (filePath, attempts = 0) => {
  const maxAttempts = 5;
  const retryable = new Set(['EBUSY', 'EPERM']);
  return fs.promises.unlink(filePath).catch(err => {
    if (retryable.has(err.code) && attempts < maxAttempts) {
      const delay = 150 * (attempts + 1);
      return new Promise((resolve, reject) => {
        setTimeout(() => {
          unlinkWithRetry(filePath, attempts + 1).then(resolve).catch(reject);
        }, delay);
      });
    }
    throw err;
  });
};

// POST /upload — Dropzone’dan dosya yükleme (Frontend JS fetch ile çağrılır)
app.post('/upload', upload.single('dzFile'), (req, res) => {
  if (!req.file) {
    return res.status(400).send('No file uploaded.');
  }
  try {
    const templateId = parseId(req.body.templateId);
    const categoryId = parseId(req.body.categoryId);
    const documentRecord = createDocumentEntry({
      templateId: templateId || null,
      categoryId: categoryId || null,
      userId: parseId(req.body.userId) || defaultUserId,
      filename: req.file.filename,
      originalName: req.file.originalname,
      mimeType: req.file.mimetype,
      size: req.file.size,
      status: 'uploaded'
    });
    console.log('Uploaded file stored as document:', documentRecord);
    res.json({
      message: 'File uploaded successfully! Processing will start.',
      document: documentRecord,
      filename: req.file.filename,
      originalName: req.file.originalname,
      size: req.file.size,
      mimeType: req.file.mimetype
    });
  } catch (err) {
    console.error('Failed to persist uploaded file metadata:', err);
    res.status(500).json({ message: 'Upload saved but metadata could not be stored.' });
  }
});

// GET /uploads/list — Yüklenen dosyaların hafif listesi (dashboard doldurmak için)
app.get('/uploads/list', (req, res) => {
  const uploadsDir = path.join(__dirname, 'uploads');
  fs.promises.readdir(uploadsDir, { withFileTypes: true })
    .then(entries => Promise.all(
      entries
        .filter(entry => entry.isFile())
        .map(async entry => {
          const parts = entry.name.split('-');
          const timestamp = Number(parts[0]);
          const originalName = parts.length > 1 ? parts.slice(1).join('-') : entry.name;
          let size = null;
          try {
            const stat = await fs.promises.stat(path.join(uploadsDir, entry.name));
            size = stat.size;
          } catch (statErr) {
            console.warn('Unable to read file stats for', entry.name, statErr);
          }
          return {
            filename: entry.name,
            originalName,
            uploadedAt: Number.isFinite(timestamp) ? timestamp : null,
            size,
            url: `/uploads/${entry.name}`,
            mimeType: guessMimeType(entry.name)
          };
        })
    ))
    .then(files => res.json({ files }))
    .catch(err => {
      if (err.code === 'ENOENT') {
        return res.json({ files: [] });
      }
      console.error('Failed to read uploads directory:', err);
      res.status(500).json({ message: 'Uploads directory cannot be read.' });
    });
});

// DELETE /uploads/:filename — Tek dosyayı sil
app.delete('/uploads/:filename', (req, res) => {
  const safeName = path.basename(req.params.filename);
  if (!safeName) {
    return res.status(400).json({ message: 'Invalid file name.' });
  }
  const filePath = path.join(__dirname, 'uploads', safeName);
  unlinkWithRetry(filePath)
    .then(() => res.json({ message: 'File deleted successfully.' }))
    .catch(err => {
      if (err.code === 'ENOENT') {
        return res.json({ message: 'File already removed.' });
      }
      console.error('Failed to delete uploaded file:', err);
      res.status(500).json({ message: 'File could not be deleted.' });
    });
});

// Kategori uçları
app.get('/categories', (_req, res) => {
  try {
    const categories = listCategories();
    res.json({ categories });
  } catch (err) {
    console.error('Failed to list categories:', err);
    res.status(500).json({ message: 'Kategori listesi getirilemedi.' });
  }
});

app.post('/categories', (req, res) => {
  try {
    const category = createCategory({
      name: req.body.name,
      description: req.body.description
    });
    res.status(201).json({ category });
  } catch (err) {
    console.error('Failed to create category:', err);
    const status = err.code === 'SQLITE_CONSTRAINT_UNIQUE' ? 409 : 400;
    res.status(status).json({ message: err.message || 'Kategori kaydedilemedi.' });
  }
});

// Şablon uçları
const handleCreateTemplate = (req, res) => {
  const categoryId = parseId(req.body.categoryId);
  if (!categoryId) {
    return res.status(400).json({ message: 'Geçerli bir kategori seçmelisiniz.' });
  }
  const fields = parseFieldsPayload(req.body.fields);
  try {
    const template = createTemplate({
      name: req.body.name,
      description: req.body.description,
      categoryId,
      userId: parseId(req.body.userId) || defaultUserId,
      fields
    });
    res.status(201).json({ template });
  } catch (err) {
    console.error('Failed to create template:', err);
    res.status(400).json({ message: err.message || 'Şablon kaydedilemedi.' });
  }
};

app.get('/templates', (req, res) => {
  try {
    const templates = listTemplates({ categoryId: parseId(req.query.categoryId) });
    res.json({ templates });
  } catch (err) {
    console.error('Failed to list templates:', err);
    res.status(500).json({ message: 'Şablon listesi getirilemedi.' });
  }
});

app.get('/templates/:id', (req, res) => {
  const templateId = parseId(req.params.id);
  if (!templateId) {
    return res.status(400).json({ message: 'Geçersiz şablon ID.' });
  }
  try {
    const template = getTemplateById(templateId);
    if (!template) {
      return res.status(404).json({ message: 'Şablon bulunamadı.' });
    }
      // Tarayıcının bu isteği önbelleğe almasını engelle.
    // Bu, bir alan silindikten sonra şablonun güncel halinin gelmesini sağlar.
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    res.json({ template });
  } catch (err) {
    console.error('Failed to fetch template:', err);
    res.status(500).json({ message: 'Şablon getirilemedi.' });
  }
});

app.put('/templates/:id', (req, res) => {
  const templateId = parseId(req.params.id);
  if (!templateId) {
    return res.status(400).json({ message: 'Geçersiz şablon ID.' });
  }
  try {
    const template = updateTemplateName(templateId, req.body.name);
    if (!template) {
      return res.status(404).json({ message: 'Şablon bulunamadı.' });
    }
    res.json({ template });
  } catch (err) {
    console.error('Failed to update template:', err);
    res.status(400).json({ message: err.message || 'Şablon güncellenemedi.' });
  }
});
app.put('/templates/:id/fields', (req, res) => {
  const templateId = parseId(req.params.id);
  if (!templateId) {
    return res.status(400).json({ message: 'Geçersiz şablon ID.' });
  }
  const fields = parseFieldsPayload(req.body.fields);
  try {
    const template = updateTemplateFields(templateId, fields);
    res.json({ template });
  } catch (err) {
    console.error(`Failed to update fields for template ${templateId}:`, err);
    const status = err.message === 'Şablon bulunamadı.' ? 404 : 400;
    res.status(status).json({ message: err.message || 'Şablon alanları güncellenemedi.' });
  }
});

app.post('/templates', handleCreateTemplate);
app.post('/create-template', handleCreateTemplate);
app.delete('/templates/:id', (req, res) => {
  const templateId = parseId(req.params.id);
  if (!templateId) {
    return res.status(400).json({ message: 'Geçersiz şablon ID.' });
  }
  try {
    const deleted = deleteTemplate(templateId);
    if (!deleted) {
      return res.status(404).json({ message: 'Silinecek şablon bulunamadı.' });
    }
    res.json({ message: 'Şablon başarıyla silindi.' });
  } catch (err) {
    console.error('Failed to delete template:', err);
    res.status(500).json({ message: 'Şablon silinirken bir hata oluştu.' });
  }
});

app.delete('/templates/:templateId/fields/:fieldId', (req, res) => {
  const templateId = parseId(req.params.templateId);
  const fieldId = parseId(req.params.fieldId);
  if (!templateId || !fieldId) {
    return res.status(400).json({ message: 'Geçersiz şablon veya alan ID.' });
  }
  try {
    const deleted = deleteTemplateField(fieldId);
    if (!deleted) {
      return res.status(404).json({ message: 'Silinecek şablon alanı bulunamadı.' });
    }
    res.json({ message: 'Şablon alanı başarıyla silindi.' });
  } catch (err) {
    console.error('Failed to delete template field:', err);
    res.status(500).json({ message: 'Şablon alanı silinirken bir hata oluştu.' });
  }
});

// Doküman uçları
app.get('/documents', (req, res) => {
  try {
    const documents = listDocuments({ templateId: parseId(req.query.templateId) });
    res.json({ documents });
  } catch (err) {
    console.error('Failed to list documents:', err);
    res.status(500).json({ message: 'Dokümanlar getirilemedi.' });
  }
});

app.get('/documents/:id', (req, res) => {
  const documentId = parseId(req.params.id);
  if (!documentId) {
    return res.status(400).json({ message: 'Geçersiz doküman ID.' });
  }
  try {
    const document = getDocumentById(documentId);
    if (!document) {
      return res.status(404).json({ message: 'Doküman bulunamadı.' });
    }
    res.json({ document });
  } catch (err) {
    console.error('Failed to read document:', err);
    res.status(500).json({ message: 'Doküman getirilemedi.' });
  }
});

const handleDocumentValues = (documentId, body, res) => {
  if (!documentId) {
    return res.status(400).json({ message: 'Geçersiz doküman ID.' });
  }
  const values = Array.isArray(body.values) ? body.values : parseFieldsPayload(body.values);
  if (!values.length) {
    return res.status(400).json({ message: 'En az bir alan değeri göndermelisiniz.' });
  }
  try {
    const document = saveDocumentValues(documentId, values);
    if (!document) {
      return res.status(404).json({ message: 'Doküman bulunamadı.' });
    }
    res.json({ document });
  } catch (err) {
    console.error('Failed to store document values:', err);
    res.status(500).json({ message: 'Değerler kaydedilemedi.' });
  }
};

app.post('/documents/:id/values', (req, res) => {
  handleDocumentValues(parseId(req.params.id), req.body, res);
});
// POST /save-data — UI’dan gelen kayıt işlemlerini karşılar
app.post('/save-data', (req, res) => {
  handleDocumentValues(parseId(req.body.documentId), req.body, res);
});


// Sunucuyu başlat
app.listen(port, () => {
  console.log(`Server started at http://localhost:${port}`);
});
