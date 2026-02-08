/* ========================================
   HTML to ePub Converter - Application Logic
   ======================================== */

(function () {
    'use strict';

    // ── State ──────────────────────────────────────────────

    const state = {
        owner: '',
        repo: '',
        branch: '',
        path: '',
        bookData: null,
        epubBlob: null
    };

    // ── DOM References ─────────────────────────────────────

    const dom = {
        repoUrl: document.getElementById('repo-url'),
        customNamingToggle: document.getElementById('custom-naming-toggle'),
        customNamingSection: document.getElementById('custom-naming-section'),
        indexFile: document.getElementById('index-file'),
        forewordFile: document.getElementById('foreword-file'),
        chapterPattern: document.getElementById('chapter-pattern'),
        chapterStart: document.getElementById('chapter-start'),
        chapterEnd: document.getElementById('chapter-end'),
        epilogueFile: document.getElementById('epilogue-file'),
        analyzeBtn: document.getElementById('analyze-btn'),
        inputSection: document.getElementById('input-section'),
        previewSection: document.getElementById('preview-section'),
        bookMetadata: document.getElementById('book-metadata'),
        bookToc: document.getElementById('book-toc'),
        generateBtn: document.getElementById('generate-btn'),
        backBtn: document.getElementById('back-btn'),
        progressSection: document.getElementById('progress-section'),
        progressFill: document.getElementById('progress-fill'),
        progressText: document.getElementById('progress-text'),
        downloadSection: document.getElementById('download-section'),
        downloadInfo: document.getElementById('download-info'),
        downloadBtn: document.getElementById('download-btn'),
        restartBtn: document.getElementById('restart-btn'),
        errorSection: document.getElementById('error-section'),
        errorMessage: document.getElementById('error-message'),
        errorDismissBtn: document.getElementById('error-dismiss-btn')
    };

    // ── GitHub URL Parsing ─────────────────────────────────

    function parseGitHubUrl(url) {
        url = url.trim().replace(/\/$/, '');

        // Format: https://github.com/owner/repo/tree/branch/path
        var match = url.match(
            /^https?:\/\/github\.com\/([^\/]+)\/([^\/]+)\/tree\/([^\/]+)\/(.+)$/
        );
        if (match) {
            return {
                owner: match[1],
                repo: match[2],
                branch: match[3],
                path: match[4].replace(/\/$/, '')
            };
        }

        // Format: https://github.com/owner/repo/tree/branch (root)
        match = url.match(
            /^https?:\/\/github\.com\/([^\/]+)\/([^\/]+)\/tree\/([^\/]+)\/?$/
        );
        if (match) {
            return {
                owner: match[1],
                repo: match[2],
                branch: match[3],
                path: ''
            };
        }

        // Format: https://github.com/owner/repo (default branch, root)
        match = url.match(
            /^https?:\/\/github\.com\/([^\/]+)\/([^\/]+)\/?$/
        );
        if (match) {
            return {
                owner: match[1],
                repo: match[2],
                branch: 'main',
                path: ''
            };
        }

        throw new Error(
            'Invalid GitHub URL. Expected format: https://github.com/owner/repo/tree/branch/path'
        );
    }

    function buildRawUrl(file) {
        var base = 'https://raw.githubusercontent.com/' +
            state.owner + '/' + state.repo + '/' + state.branch;
        if (state.path) {
            base += '/' + state.path;
        }
        return base + '/' + file;
    }

    // ── Fetching ───────────────────────────────────────────

    async function fetchText(url) {
        var response = await fetch(url);
        if (!response.ok) {
            throw new Error('Failed to fetch ' + url + ' (' + response.status + ')');
        }
        return response.text();
    }

    async function fetchBinary(url) {
        var response = await fetch(url);
        if (!response.ok) {
            return null;
        }
        return response.arrayBuffer();
    }

    // ── Index Parsing ──────────────────────────────────────

    function parseIndexHtml(html) {
        var parser = new DOMParser();
        var doc = parser.parseFromString(html, 'text/html');

        // Extract metadata from JSON-LD
        var metadata = {
            title: '',
            author: '',
            description: '',
            genre: '',
            copyrightYear: '',
            license: '',
            language: 'en'
        };

        var jsonLdEl = doc.querySelector('script[type="application/ld+json"]');
        if (jsonLdEl) {
            try {
                var ld = JSON.parse(jsonLdEl.textContent);
                metadata.title = ld.name || '';
                if (ld.author) {
                    metadata.author = ld.author.name || '';
                }
                metadata.description = ld.description || '';
                metadata.genre = ld.genre || '';
                metadata.copyrightYear = ld.copyrightYear || '';
                metadata.license = ld.license || '';
                metadata.language = ld.inLanguage || 'en';
            } catch (e) {
                /* ignore */
            }
        }

        // Fallbacks from meta tags
        if (!metadata.title) {
            var titleEl = doc.querySelector('title');
            if (titleEl) {
                metadata.title = titleEl.textContent.split('|')[0].trim();
            } else {
                metadata.title = 'Untitled';
            }
        }
        if (!metadata.author) {
            var authorMeta = doc.querySelector('meta[name="author"]');
            metadata.author = authorMeta ? authorMeta.getAttribute('content') : 'Unknown Author';
        }
        if (!metadata.description) {
            var descMeta = doc.querySelector('meta[name="description"]');
            metadata.description = descMeta ? descMeta.getAttribute('content') : '';
        }

        // Extract table of contents
        var chapters = [];
        var tocSections = doc.querySelectorAll('.toc-section');
        if (tocSections.length > 0) {
            tocSections.forEach(function (section) {
                var partEl = section.querySelector('.toc-part');
                var partName = partEl ? partEl.textContent.trim() : null;

                var links = section.querySelectorAll('.toc-item');
                links.forEach(function (link) {
                    var href = link.getAttribute('href');
                    var titleText = link.textContent.trim();
                    var isSpecial = link.classList.contains('toc-special');
                    chapters.push({
                        file: href,
                        title: titleText,
                        part: partName,
                        isSpecial: isSpecial
                    });
                });
            });
        }

        // Extract copyright block
        var copyrightEl = doc.querySelector('.book-copyright');
        var copyright = copyrightEl ? copyrightEl.innerHTML : '';

        return { metadata: metadata, chapters: chapters, copyright: copyright };
    }

    // ── Content Extraction ─────────────────────────────────

    function extractContent(html) {
        var parser = new DOMParser();
        var doc = parser.parseFromString(html, 'text/html');

        var content = doc.querySelector('article.chapter-content') ||
            doc.querySelector('article') ||
            doc.querySelector('.chapter-content') ||
            doc.querySelector('.chapter-body');

        if (!content) {
            content = doc.body.cloneNode(true);
            var removeSelectors = [
                'nav', 'footer', 'script', 'style',
                '.nav-container', '#nav-container',
                '#chapter-nav-top-container', '#chapter-nav-bottom-container',
                '.chapter-feedback', '.book-copyright', '.resource-footer',
                '.book-header'
            ];
            removeSelectors.forEach(function (sel) {
                content.querySelectorAll(sel).forEach(function (el) { el.remove(); });
            });
        }

        // Remove scripts and nav fragments from content
        content.querySelectorAll('script, style, #chapter-nav-top-container, #chapter-nav-bottom-container').forEach(
            function (el) { el.remove(); }
        );

        return content.innerHTML;
    }

    function extractChapterTitle(html) {
        var parser = new DOMParser();
        var doc = parser.parseFromString(html, 'text/html');
        var h1 = doc.querySelector('h1');
        if (h1) return h1.textContent.trim();
        var titleEl = doc.querySelector('title');
        if (titleEl) return titleEl.textContent.split('|')[0].trim();
        return 'Untitled';
    }

    // ── Image Handling ─────────────────────────────────────

    function findImages(htmlContent, chapterFileUrl) {
        var parser = new DOMParser();
        var doc = parser.parseFromString('<div>' + htmlContent + '</div>', 'text/html');
        var images = [];

        doc.querySelectorAll('img').forEach(function (img) {
            var src = img.getAttribute('src');
            if (!src) return;

            var absoluteUrl;
            if (src.startsWith('http://') || src.startsWith('https://')) {
                absoluteUrl = src;
            } else {
                // Resolve relative to the chapter file's URL
                try {
                    absoluteUrl = new URL(src, chapterFileUrl).href;
                } catch (e) {
                    absoluteUrl = src;
                }
            }

            var filename = src.split('/').pop().split('?')[0].split('#')[0];
            images.push({
                originalSrc: src,
                absoluteUrl: absoluteUrl,
                filename: filename
            });
        });

        return images;
    }

    function getImageMediaType(filename) {
        var ext = filename.split('.').pop().toLowerCase();
        var types = {
            jpg: 'image/jpeg',
            jpeg: 'image/jpeg',
            png: 'image/png',
            gif: 'image/gif',
            svg: 'image/svg+xml',
            webp: 'image/webp'
        };
        return types[ext] || 'image/jpeg';
    }

    // ── XHTML Conversion ───────────────────────────────────

    function contentToXhtml(htmlString) {
        var doc = document.implementation.createHTMLDocument('');
        doc.body.innerHTML = htmlString;

        var serializer = new XMLSerializer();
        var xhtml = '';
        for (var i = 0; i < doc.body.childNodes.length; i++) {
            xhtml += serializer.serializeToString(doc.body.childNodes[i]);
        }

        // Remove redundant xmlns declarations from inner elements
        xhtml = xhtml.replace(/ xmlns="http:\/\/www\.w3\.org\/1999\/xhtml"/g, '');
        return xhtml;
    }

    function wrapInXhtml(content, title) {
        var xhtmlContent = contentToXhtml(content);
        return '<?xml version="1.0" encoding="UTF-8"?>\n' +
            '<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.1//EN"\n' +
            '  "http://www.w3.org/TR/xhtml11/DTD/xhtml11.dtd">\n' +
            '<html xmlns="http://www.w3.org/1999/xhtml">\n' +
            '<head>\n' +
            '  <title>' + escapeXml(title) + '</title>\n' +
            '  <link rel="stylesheet" type="text/css" href="stylesheet.css"/>\n' +
            '</head>\n' +
            '<body>\n' +
            xhtmlContent + '\n' +
            '</body>\n' +
            '</html>';
    }

    // ── ePub Generation ────────────────────────────────────

    function generateUUID() {
        return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) {
            var r = Math.random() * 16 | 0;
            var v = c === 'x' ? r : (r & 0x3 | 0x8);
            return v.toString(16);
        });
    }

    function escapeXml(str) {
        return str
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&apos;');
    }

    function generateEpubStylesheet() {
        return [
            'body {',
            '  font-family: Georgia, "Times New Roman", serif;',
            '  line-height: 1.6;',
            '  margin: 1em;',
            '  color: #241826;',
            '}',
            '',
            'h1 {',
            '  font-size: 1.6em;',
            '  margin-top: 0.5em;',
            '  margin-bottom: 0.5em;',
            '  line-height: 1.2;',
            '}',
            '',
            'h2 {',
            '  font-size: 1.3em;',
            '  margin-top: 1em;',
            '  margin-bottom: 0.5em;',
            '}',
            '',
            'h3 {',
            '  font-size: 1.1em;',
            '  margin-top: 1em;',
            '  margin-bottom: 0.5em;',
            '}',
            '',
            'p {',
            '  margin-bottom: 0.8em;',
            '  text-align: justify;',
            '}',
            '',
            'a {',
            '  color: #D33E5D;',
            '  text-decoration: none;',
            '}',
            '',
            'img {',
            '  max-width: 100%;',
            '  height: auto;',
            '}',
            '',
            '/* Chapter header styling */',
            '.chapter-header {',
            '  margin-bottom: 2em;',
            '  text-align: center;',
            '}',
            '',
            '.part-label {',
            '  font-size: 0.85em;',
            '  text-transform: uppercase;',
            '  letter-spacing: 0.1em;',
            '  color: #888;',
            '  margin-bottom: 0.5em;',
            '  display: block;',
            '}',
            '',
            '.chapter-number {',
            '  display: block;',
            '  font-size: 0.8em;',
            '  color: #999;',
            '  margin-bottom: 0.2em;',
            '}',
            '',
            '.chapter-body p {',
            '  margin-bottom: 1em;',
            '}',
            '',
            '/* Email block styling */',
            '.email-block {',
            '  margin: 1.5em 1.5em;',
            '  padding: 1em;',
            '  border-left: 3px solid #D1B0B3;',
            '  font-style: italic;',
            '}',
            '',
            '.email-block p {',
            '  margin-bottom: 0.5em;',
            '}',
            '',
            '.short-line {',
            '  margin-bottom: 0.3em;',
            '}',
            '',
            '/* Title page */',
            '.title-page {',
            '  text-align: center;',
            '  padding-top: 30%;',
            '}',
            '',
            '.title-page h1 {',
            '  font-size: 2em;',
            '  margin-bottom: 0.3em;',
            '}',
            '',
            '.title-page .book-subtitle {',
            '  font-size: 1.1em;',
            '  color: #666;',
            '  margin-bottom: 1.5em;',
            '  font-style: italic;',
            '}',
            '',
            '.title-page .book-author {',
            '  font-size: 1em;',
            '  color: #444;',
            '}',
            '',
            '.title-page .book-description {',
            '  font-size: 0.9em;',
            '  margin-top: 2em;',
            '  text-align: justify;',
            '  color: #555;',
            '}',
            '',
            '/* Copyright page */',
            '.copyright-page {',
            '  margin-top: 3em;',
            '  font-size: 0.85em;',
            '  color: #666;',
            '}',
            '',
            '.copyright-page p {',
            '  margin-bottom: 0.5em;',
            '  text-align: left;',
            '}',
            '',
            '.copyright-details {',
            '  font-size: 0.9em;',
            '  color: #888;',
            '}',
            '',
            '/* Blockquote */',
            'blockquote {',
            '  margin: 1em 1.5em;',
            '  padding-left: 1em;',
            '  border-left: 3px solid #D1B0B3;',
            '  color: #555;',
            '  font-style: italic;',
            '}',
            '',
            '/* Lists */',
            'ul, ol {',
            '  margin: 0.8em 0 0.8em 1.5em;',
            '}',
            '',
            'li {',
            '  margin-bottom: 0.3em;',
            '}',
            '',
            '/* Tables */',
            'table {',
            '  border-collapse: collapse;',
            '  margin: 1em 0;',
            '  width: 100%;',
            '}',
            '',
            'th, td {',
            '  border: 1px solid #ccc;',
            '  padding: 0.4em 0.6em;',
            '  text-align: left;',
            '}',
            '',
            'th {',
            '  background-color: #f0f0f0;',
            '  font-weight: bold;',
            '}'
        ].join('\n');
    }

    function generateTitlePage(bookData) {
        var m = bookData.metadata;

        // Try to extract subtitle from the title (split on colon or pipe)
        var mainTitle = m.title;
        var subtitle = '';
        var colonIdx = m.title.indexOf(':');
        if (colonIdx > 0) {
            mainTitle = m.title.substring(0, colonIdx).trim();
            subtitle = m.title.substring(colonIdx + 1).trim();
        }

        var body = '<div class="title-page">\n' +
            '  <h1>' + escapeXml(mainTitle) + '</h1>\n';
        if (subtitle) {
            body += '  <p class="book-subtitle">' + escapeXml(subtitle) + '</p>\n';
        }
        body += '  <p class="book-author">by ' + escapeXml(m.author) + '</p>\n';
        if (m.description) {
            body += '  <p class="book-description">' + escapeXml(m.description) + '</p>\n';
        }
        body += '</div>';

        return wrapInXhtml(body, m.title);
    }

    function generateCopyrightPage(bookData) {
        var body = '<div class="copyright-page">\n' +
            contentToXhtml(bookData.copyright) + '\n' +
            '</div>';
        return wrapInXhtml(body, 'Copyright');
    }

    function generateOpf(metadata, manifestItems, spineItems) {
        var uuid = 'urn:uuid:' + generateUUID();
        var lines = [
            '<?xml version="1.0" encoding="UTF-8"?>',
            '<package xmlns="http://www.idpf.org/2007/opf" unique-identifier="BookId" version="2.0">',
            '  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:opf="http://www.idpf.org/2007/opf">',
            '    <dc:title>' + escapeXml(metadata.title) + '</dc:title>',
            '    <dc:creator opf:role="aut">' + escapeXml(metadata.author) + '</dc:creator>',
            '    <dc:language>' + escapeXml(metadata.language) + '</dc:language>',
            '    <dc:identifier id="BookId">' + uuid + '</dc:identifier>'
        ];

        if (metadata.description) {
            lines.push('    <dc:description>' + escapeXml(metadata.description) + '</dc:description>');
        }
        if (metadata.genre) {
            lines.push('    <dc:subject>' + escapeXml(metadata.genre) + '</dc:subject>');
        }
        if (metadata.copyrightYear) {
            lines.push('    <dc:date>' + metadata.copyrightYear + '</dc:date>');
        }
        if (metadata.license) {
            lines.push('    <dc:rights>' + escapeXml(metadata.license) + '</dc:rights>');
        }

        lines.push('  </metadata>');
        lines.push('  <manifest>');
        lines.push('    <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>');

        manifestItems.forEach(function (item) {
            lines.push('    <item id="' + escapeXml(item.id) + '" href="' +
                escapeXml(item.href) + '" media-type="' + escapeXml(item.mediaType) + '"/>');
        });

        lines.push('  </manifest>');
        lines.push('  <spine toc="ncx">');

        spineItems.forEach(function (id) {
            lines.push('    <itemref idref="' + escapeXml(id) + '"/>');
        });

        lines.push('  </spine>');
        lines.push('</package>');

        return lines.join('\n');
    }

    function generateNcx(metadata, navPoints) {
        var uuid = 'urn:uuid:' + generateUUID();

        // Determine depth (do we have parts?)
        var hasParts = navPoints.some(function (np) { return np.children && np.children.length > 0; });
        var depth = hasParts ? 2 : 1;

        var lines = [
            '<?xml version="1.0" encoding="UTF-8"?>',
            '<!DOCTYPE ncx PUBLIC "-//NISO//DTD ncx 2005-1//EN" "http://www.daisy.org/z3986/2005/ncx-2005-1.dtd">',
            '<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">',
            '  <head>',
            '    <meta name="dtb:uid" content="' + uuid + '"/>',
            '    <meta name="dtb:depth" content="' + depth + '"/>',
            '    <meta name="dtb:totalPageCount" content="0"/>',
            '    <meta name="dtb:maxPageNumber" content="0"/>',
            '  </head>',
            '  <docTitle>',
            '    <text>' + escapeXml(metadata.title) + '</text>',
            '  </docTitle>',
            '  <navMap>'
        ];

        function renderNavPoint(np, indent) {
            lines.push(indent + '<navPoint id="' + escapeXml(np.id) +
                '" playOrder="' + np.playOrder + '">');
            lines.push(indent + '  <navLabel><text>' + escapeXml(np.label) + '</text></navLabel>');
            lines.push(indent + '  <content src="' + escapeXml(np.src) + '"/>');
            if (np.children) {
                np.children.forEach(function (child) {
                    renderNavPoint(child, indent + '  ');
                });
            }
            lines.push(indent + '</navPoint>');
        }

        navPoints.forEach(function (np) {
            renderNavPoint(np, '    ');
        });

        lines.push('  </navMap>');
        lines.push('</ncx>');

        return lines.join('\n');
    }

    // ── ePub Assembly ──────────────────────────────────────

    async function assembleEpub(bookData, progressCallback) {
        var zip = new JSZip();

        // mimetype must be first and uncompressed
        zip.file('mimetype', 'application/epub+zip', { compression: 'STORE' });

        // META-INF/container.xml
        zip.file('META-INF/container.xml', [
            '<?xml version="1.0" encoding="UTF-8"?>',
            '<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">',
            '  <rootfiles>',
            '    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>',
            '  </rootfiles>',
            '</container>'
        ].join('\n'));

        // Stylesheet
        var epubCss = generateEpubStylesheet();
        zip.file('OEBPS/stylesheet.css', epubCss);

        var manifestItems = [
            { id: 'stylesheet', href: 'stylesheet.css', mediaType: 'text/css' }
        ];
        var spineItems = [];
        var navPoints = [];
        var playOrder = 1;
        var allImages = {};

        // Title page
        var titleXhtml = generateTitlePage(bookData);
        zip.file('OEBPS/title.xhtml', titleXhtml);
        manifestItems.push({ id: 'title-page', href: 'title.xhtml', mediaType: 'application/xhtml+xml' });
        spineItems.push('title-page');
        navPoints.push({
            id: 'navpoint-title',
            label: 'Title Page',
            src: 'title.xhtml',
            playOrder: playOrder++
        });

        // Process chapters
        var total = bookData.chapters.length;
        var completed = 0;

        // Group chapters by part for NCX hierarchy
        var currentPartName = null;
        var currentPartNavPoint = null;

        for (var i = 0; i < bookData.chapters.length; i++) {
            var chapter = bookData.chapters[i];
            progressCallback('Fetching: ' + chapter.title, completed / total);

            try {
                var chapterUrl = buildRawUrl(chapter.file);
                var html = await fetchText(chapterUrl);
                var content = extractContent(html);

                // If custom mode and title was generated, try to get real title
                if (chapter.titleFromPattern) {
                    var realTitle = extractChapterTitle(html);
                    if (realTitle && realTitle !== 'Untitled') {
                        chapter.title = realTitle;
                    }
                }

                // Process images
                var images = findImages(content, chapterUrl);
                for (var j = 0; j < images.length; j++) {
                    var img = images[j];
                    if (!allImages[img.filename]) {
                        try {
                            var imageData = await fetchBinary(img.absoluteUrl);
                            if (imageData) {
                                allImages[img.filename] = imageData;
                            }
                        } catch (e) {
                            /* skip failed images */
                        }
                    }
                    // Update src in content
                    content = content.split(img.originalSrc).join('images/' + img.filename);
                }

                // Create XHTML file
                var chapterId = chapter.file
                    .replace(/\.html?$/, '')
                    .replace(/[^a-zA-Z0-9-]/g, '-');
                var xhtmlFilename = chapterId + '.xhtml';
                var xhtml = wrapInXhtml(content, chapter.title);

                zip.file('OEBPS/' + xhtmlFilename, xhtml);
                manifestItems.push({
                    id: chapterId,
                    href: xhtmlFilename,
                    mediaType: 'application/xhtml+xml'
                });
                spineItems.push(chapterId);

                // Build nav points with part hierarchy
                var navPoint = {
                    id: 'navpoint-' + chapterId,
                    label: chapter.title,
                    src: xhtmlFilename,
                    playOrder: playOrder++
                };

                if (chapter.part && chapter.part !== currentPartName) {
                    // Start a new part group
                    currentPartName = chapter.part;
                    currentPartNavPoint = {
                        id: 'navpoint-part-' + i,
                        label: chapter.part,
                        src: xhtmlFilename,
                        playOrder: playOrder++,
                        children: [navPoint]
                    };
                    navPoints.push(currentPartNavPoint);
                } else if (chapter.part && currentPartNavPoint) {
                    // Add to current part group
                    currentPartNavPoint.children.push(navPoint);
                } else {
                    // No part grouping (foreword, epilogue, or flat structure)
                    currentPartNavPoint = null;
                    currentPartName = null;
                    navPoints.push(navPoint);
                }

                chapter.processed = true;
            } catch (e) {
                console.warn('Failed to process: ' + chapter.file, e);
                chapter.processed = false;
                chapter.error = e.message;
            }

            completed++;
            progressCallback('Fetched: ' + chapter.title, completed / total);
        }

        // Copyright page
        if (bookData.copyright) {
            var copyrightXhtml = generateCopyrightPage(bookData);
            zip.file('OEBPS/copyright.xhtml', copyrightXhtml);
            manifestItems.push({
                id: 'copyright-page',
                href: 'copyright.xhtml',
                mediaType: 'application/xhtml+xml'
            });
            spineItems.push('copyright-page');
            navPoints.push({
                id: 'navpoint-copyright',
                label: 'Copyright',
                src: 'copyright.xhtml',
                playOrder: playOrder++
            });
        }

        // Add images to manifest and zip
        var imageFilenames = Object.keys(allImages);
        for (var k = 0; k < imageFilenames.length; k++) {
            var fname = imageFilenames[k];
            var imgId = 'img-' + fname.replace(/[^a-zA-Z0-9-_.]/g, '-');
            zip.file('OEBPS/images/' + fname, allImages[fname]);
            manifestItems.push({
                id: imgId,
                href: 'images/' + fname,
                mediaType: getImageMediaType(fname)
            });
        }

        progressCallback('Creating ePub package...', 1);

        // Generate OPF
        var opf = generateOpf(bookData.metadata, manifestItems, spineItems);
        zip.file('OEBPS/content.opf', opf);

        // Generate NCX
        var ncx = generateNcx(bookData.metadata, navPoints);
        zip.file('OEBPS/toc.ncx', ncx);

        // Generate the zip blob
        var blob = await zip.generateAsync({
            type: 'blob',
            mimeType: 'application/epub+zip',
            compression: 'DEFLATE',
            compressionOptions: { level: 9 }
        });

        return blob;
    }

    // ── UI Helpers ──────────────────────────────────────────

    function showSection(sectionId) {
        ['input-section', 'preview-section', 'progress-section',
            'download-section'].forEach(function (id) {
                document.getElementById(id).classList.add('hidden');
            });
        document.getElementById(sectionId).classList.remove('hidden');
    }

    function showError(message) {
        dom.errorMessage.textContent = message;
        dom.errorSection.classList.remove('hidden');
    }

    function hideError() {
        dom.errorSection.classList.add('hidden');
    }

    function updateProgress(text, fraction) {
        dom.progressFill.style.width = Math.round(fraction * 100) + '%';
        dom.progressText.textContent = text;
    }

    function renderPreview(bookData) {
        // Metadata
        var m = bookData.metadata;
        var metaHtml = '<div class="meta-grid">';
        metaHtml += '<span class="meta-label">Title</span><span class="meta-value">' + escapeHtml(m.title) + '</span>';
        metaHtml += '<span class="meta-label">Author</span><span class="meta-value">' + escapeHtml(m.author) + '</span>';
        if (m.description) {
            metaHtml += '<span class="meta-label">Description</span><span class="meta-value">' + escapeHtml(m.description) + '</span>';
        }
        if (m.genre) {
            metaHtml += '<span class="meta-label">Genre</span><span class="meta-value">' + escapeHtml(m.genre) + '</span>';
        }
        if (m.language) {
            metaHtml += '<span class="meta-label">Language</span><span class="meta-value">' + escapeHtml(m.language) + '</span>';
        }
        if (m.copyrightYear) {
            metaHtml += '<span class="meta-label">Year</span><span class="meta-value">' + escapeHtml(String(m.copyrightYear)) + '</span>';
        }
        metaHtml += '</div>';
        dom.bookMetadata.innerHTML = metaHtml;

        // Table of Contents
        var tocHtml = '<div class="preview-toc"><h3>Chapters Found</h3>';
        var currentPart = null;

        bookData.chapters.forEach(function (ch) {
            if (ch.part && ch.part !== currentPart) {
                currentPart = ch.part;
                tocHtml += '<div class="preview-part">' + escapeHtml(ch.part) + '</div>';
            }
            var cls = 'preview-chapter' + (ch.isSpecial ? ' special' : '');
            tocHtml += '<div class="' + cls + '">' + escapeHtml(ch.title) + '</div>';
        });

        tocHtml += '<p class="chapter-count">' + bookData.chapters.length + ' chapters total</p>';
        tocHtml += '</div>';
        dom.bookToc.innerHTML = tocHtml;
    }

    function escapeHtml(str) {
        var div = document.createElement('div');
        div.textContent = str;
        return div.innerHTML;
    }

    function sanitizeFilename(title) {
        return title
            .replace(/[^a-zA-Z0-9 _-]/g, '')
            .replace(/\s+/g, '_')
            .substring(0, 60);
    }

    // ── Event Handlers ─────────────────────────────────────

    dom.customNamingToggle.addEventListener('change', function () {
        if (this.checked) {
            dom.customNamingSection.classList.remove('hidden');
        } else {
            dom.customNamingSection.classList.add('hidden');
        }
    });

    dom.analyzeBtn.addEventListener('click', async function () {
        hideError();

        var url = dom.repoUrl.value.trim();
        if (!url) {
            showError('Please enter a GitHub repository URL.');
            return;
        }

        // Parse URL
        try {
            var parsed = parseGitHubUrl(url);
            state.owner = parsed.owner;
            state.repo = parsed.repo;
            state.branch = parsed.branch;
            state.path = parsed.path;
        } catch (e) {
            showError(e.message);
            return;
        }

        dom.analyzeBtn.disabled = true;
        dom.analyzeBtn.textContent = 'Analyzing...';

        try {
            var isCustom = dom.customNamingToggle.checked;
            var indexFileName = isCustom ? dom.indexFile.value.trim() : 'index.html';

            if (!indexFileName) {
                throw new Error('Index file name is required.');
            }

            // Fetch the index file
            var indexUrl = buildRawUrl(indexFileName);
            var indexHtml = await fetchText(indexUrl);
            var bookInfo = parseIndexHtml(indexHtml);

            if (isCustom) {
                // Build chapter list from custom pattern
                var pattern = dom.chapterPattern.value.trim() || 'chapter-{n}.html';
                var startNum = parseInt(dom.chapterStart.value, 10) || 1;
                var endNum = parseInt(dom.chapterEnd.value, 10) || 10;

                var chapters = [];

                // Add foreword if specified
                var forewordFile = dom.forewordFile.value.trim();
                if (forewordFile) {
                    chapters.push({
                        file: forewordFile,
                        title: 'Foreword',
                        part: null,
                        isSpecial: true,
                        titleFromPattern: true
                    });
                }

                // Add chapters from pattern
                for (var n = startNum; n <= endNum; n++) {
                    chapters.push({
                        file: pattern.replace('{n}', n),
                        title: 'Chapter ' + n,
                        part: null,
                        isSpecial: false,
                        titleFromPattern: true
                    });
                }

                // Add epilogue if specified
                var epilogueFile = dom.epilogueFile.value.trim();
                if (epilogueFile) {
                    chapters.push({
                        file: epilogueFile,
                        title: 'Epilogue',
                        part: null,
                        isSpecial: true,
                        titleFromPattern: true
                    });
                }

                bookInfo.chapters = chapters;
            }

            if (bookInfo.chapters.length === 0) {
                throw new Error(
                    'No chapters found. The index page may not have a table of contents ' +
                    'with .toc-section and .toc-item elements, or try using custom naming patterns.'
                );
            }

            state.bookData = bookInfo;

            // Show preview
            renderPreview(bookInfo);
            showSection('preview-section');
        } catch (e) {
            showError('Failed to analyze book: ' + e.message);
        } finally {
            dom.analyzeBtn.disabled = false;
            dom.analyzeBtn.textContent = 'Analyze Book';
        }
    });

    dom.backBtn.addEventListener('click', function () {
        showSection('input-section');
    });

    dom.generateBtn.addEventListener('click', async function () {
        if (!state.bookData) return;

        dom.generateBtn.disabled = true;
        showSection('progress-section');
        updateProgress('Starting...', 0);

        try {
            state.epubBlob = await assembleEpub(state.bookData, updateProgress);

            // Show download section
            var sizeKB = Math.round(state.epubBlob.size / 1024);
            var sizeStr = sizeKB > 1024
                ? (sizeKB / 1024).toFixed(1) + ' MB'
                : sizeKB + ' KB';

            var failedCount = state.bookData.chapters.filter(function (ch) {
                return ch.processed === false;
            }).length;

            var info = 'Your ePub is ready. File size: ' + sizeStr + '.';
            if (failedCount > 0) {
                info += ' (' + failedCount + ' chapter(s) could not be fetched and were skipped.)';
            }
            dom.downloadInfo.textContent = info;

            showSection('download-section');
        } catch (e) {
            showSection('input-section');
            showError('Failed to generate ePub: ' + e.message);
        } finally {
            dom.generateBtn.disabled = false;
        }
    });

    dom.downloadBtn.addEventListener('click', function () {
        if (!state.epubBlob || !state.bookData) return;

        var filename = sanitizeFilename(state.bookData.metadata.title) + '.epub';
        var a = document.createElement('a');
        a.href = URL.createObjectURL(state.epubBlob);
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(a.href);
    });

    dom.restartBtn.addEventListener('click', function () {
        state.bookData = null;
        state.epubBlob = null;
        dom.repoUrl.value = '';
        showSection('input-section');
    });

    dom.errorDismissBtn.addEventListener('click', function () {
        hideError();
    });
})();
