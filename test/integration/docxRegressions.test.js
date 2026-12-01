const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { createZoteroMock, createMockItem } = require('../helpers/zotero-mock.js');

// Regression tests for DOCX conversion bugs that did not affect ODF:
//   - mixing zu: (user library) and zg: (group library) markers
//   - stray '{' / existing Zotero fields before a marker, XML entities in markers
//   - pandoc curly-brace locators (page ranges, non-numeric locators)
//   - Zotero → pandoc/markers on fields whose runs carry formatting (<w:rPr>)

const decode = s => s.replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

/** Return the parsed CSL JSON of every Zotero field in Word XML output. */
function fieldData(xml) {
    const out = [];
    const re = /<w:instrText[^>]*> ADDIN ZOTERO_ITEM CSL_CITATION ([\s\S]*?) <\/w:instrText>/g;
    let m;
    while ((m = re.exec(xml)) !== null) out.push(JSON.parse(decode(m[1])));
    return out;
}

/** A Zotero Word field as the Word plugin writes it, optionally with run formatting. */
function zoteroField(citationData, display, { rPr = false, splitInstr = false } = {}) {
    const fmt = rPr ? '<w:rPr><w:rFonts w:ascii="Calibri"/></w:rPr>' : '';
    const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const json = JSON.stringify(citationData);
    const instr = splitInstr
        ? `<w:r>${fmt}<w:instrText xml:space="preserve"> ADDIN ZOTERO_ITEM CSL_CITATION ${esc(json.slice(0, 40))}</w:instrText></w:r>` +
          `<w:r>${fmt}<w:instrText xml:space="preserve">${esc(json.slice(40))} </w:instrText></w:r>`
        : `<w:r>${fmt}<w:instrText xml:space="preserve"> ADDIN ZOTERO_ITEM CSL_CITATION ${esc(json)} </w:instrText></w:r>`;
    return `<w:r w:rsidR="00A1">${fmt}<w:fldChar w:fldCharType="begin"/></w:r>` + instr +
        `<w:r>${fmt}<w:fldChar w:fldCharType="separate"/></w:r>` +
        `<w:r>${fmt}<w:t>${esc(display)}</w:t></w:r>` +
        `<w:r>${fmt}<w:fldChar w:fldCharType="end"/></w:r>`;
}

describe('DOCX regressions', () => {
    let DOCX;

    beforeEach(() => {
        const items = {
            SMITH2020: createMockItem({ key: 'SMITH2020', id: 1, citationKey: 'smith2020', firstCreator: 'Smith', title: 'A Great Paper', year: '2020', libraryID: 1 }),
            DOEGRP01: createMockItem({ key: 'DOEGRP01', id: 3, citationKey: 'doe2018', firstCreator: 'Doe', title: 'Group Paper', year: '2018', libraryID: 2 }),
        };
        global.Zotero = createZoteroMock({ items });
        // Library-aware lookups: user library = 1, group 12345 → library 2
        Zotero.Items.getByLibraryAndKeyAsync = async (lib, key) => (items[key] && items[key].libraryID === lib ? items[key] : null);
        Zotero.Libraries.get = id => ({ libraryType: id === 1 ? 'user' : 'group' });
        Zotero.Groups.getLibraryIDFromGroupID = gid => (gid === 12345 ? 2 : false);
        Zotero.Groups.getGroupIDFromLibraryID = lid => (lid === 2 ? 12345 : false);

        delete require.cache[require.resolve('../../chrome/content/citationUtils.js')];
        delete require.cache[require.resolve('../../chrome/content/docxConverter.js')];
        global.CitationUtils = require('../../chrome/content/citationUtils.js');
        DOCX = require('../../chrome/content/docxConverter.js');
    });

    describe('mixed zu:/zg: markers', () => {
        it('adjacent zu: and zg: markers → one field with both items resolved to HTTP URIs', async () => {
            const input = '<w:p><w:r><w:t xml:space="preserve">Text { | Smith (2020) | | |zu:0:SMITH2020}{ | Doe (2018) | | |zg:12345:DOEGRP01}.</w:t></w:r></w:p>';
            const [data, ...rest] = fieldData(await DOCX.markersToCitations(input));
            assert.equal(rest.length, 0);
            assert.deepEqual(data.citationItems.map(i => i.uris[0]), [
                'http://zotero.org/users/local/testLocalKey/items/SMITH2020',
                'http://zotero.org/groups/12345/items/DOEGRP01',
            ]);
            assert.equal(data.properties.formattedCitation, '(Smith (2020); Doe (2018))');
        });

        it('zg:/zu: markers for items not in the local library still get full HTTP URIs', async () => {
            const input = '<w:p><w:r><w:t>{ | X | | |zg:777:NOTHERE1}{ | Y | | |zu:4242:NOTHERE2}</w:t></w:r></w:p>';
            const [data] = fieldData(await DOCX.markersToCitations(input));
            assert.deepEqual(data.citationItems.map(i => i.uris[0]), [
                'http://zotero.org/groups/777/items/NOTHERE1',
                'http://zotero.org/users/4242/items/NOTHERE2',
            ]);
        });

        it('Zotero → pandoc resolves group-library items', async () => {
            const cd = { citationItems: [{ uris: ['http://zotero.org/groups/12345/items/DOEGRP01'] }, { uris: ['http://zotero.org/users/local/x/items/SMITH2020'] }], properties: {} };
            const out = await DOCX.citationsToPandoc(`<w:p>${zoteroField(cd, '(Doe 2018; Smith 2020)')}</w:p>`);
            assert.ok(out.includes('[@doe2018; @smith2020]'), out);
        });
    });

    describe('marker text', () => {
        it('a stray "{" earlier in the document does not swallow text or paragraphs', async () => {
            const input = '<w:p><w:r><w:t>A {note} here.</w:t></w:r></w:p><w:p><w:r><w:t xml:space="preserve">Text { | Smith | | |zu:0:SMITH2020}.</w:t></w:r></w:p>';
            const out = await DOCX.markersToCitations(input);
            assert.ok(out.includes('A {note} here.</w:t></w:r></w:p><w:p>'), 'first paragraph must be untouched');
            const [data] = fieldData(out);
            assert.equal(data.citationItems[0].prefix, undefined);
        });

        it('an unclosed "{" in an earlier paragraph does not capture the marker', async () => {
            const input = '<w:p><w:r><w:t>Open { brace</w:t></w:r></w:p><w:p><w:r><w:t>{ see | Smith | | |zu:0:SMITH2020}</w:t></w:r></w:p>';
            const out = await DOCX.markersToCitations(input);
            assert.ok(out.includes('Open { brace</w:t></w:r></w:p>'));
            assert.equal(fieldData(out)[0].citationItems[0].prefix, 'see');
        });

        it('an existing Zotero field before a marker is left intact', async () => {
            const cd = { citationItems: [{ uris: ['http://zotero.org/users/local/x/items/SMITH2020'] }], properties: { formattedCitation: '(Smith 2020)' } };
            const input = `<w:p>${zoteroField(cd, '(Smith 2020)')}<w:r><w:t xml:space="preserve"> and { | Doe | | |zg:12345:DOEGRP01}</w:t></w:r></w:p>`;
            const fields = fieldData(await DOCX.markersToCitations(input));
            assert.equal(fields.length, 2);
            assert.deepEqual(fields[0], cd);
        });

        it('arbitrary readable text with & and quotes is not double-escaped', async () => {
            const input = '<w:p><w:r><w:t>{ | anything &amp; "whatever" | | |zu:0:SMITH2020}</w:t></w:r></w:p>';
            const out = await DOCX.markersToCitations(input);
            assert.equal(fieldData(out)[0].properties.formattedCitation, '(anything & "whatever")');
            assert.ok(!out.includes('&amp;amp;'));
        });

        it('readable text split across formatted runs', async () => {
            const input = '<w:p><w:r><w:t xml:space="preserve">{ | Smith, </w:t></w:r><w:r><w:rPr><w:i/></w:rPr><w:t>Title</w:t></w:r><w:r><w:t xml:space="preserve"> (2020) | p. 4 | |zu:0:SMITH2020}</w:t></w:r></w:p>';
            const [data] = fieldData(await DOCX.markersToCitations(input));
            assert.equal(data.properties.formattedCitation, '(Smith, Title (2020))');
            assert.equal(data.citationItems[0].locator, '4');
        });
    });

    describe('found by the end-to-end harness', () => {
        it('pandoc → ODF markers escapes titles so content.xml stays well-formed', async () => {
            const amp = createMockItem({ key: 'AMP2', id: 9, citationKey: 'amp', firstCreator: 'Jones & Lee', title: 'Cats & <Dogs>', year: '2019' });
            CitationUtils.findItemByCitationKey = async () => amp;
            const out = await CitationUtils.pandocToMarkersText('<text:p>See [@amp].</text:p>');
            assert.ok(out.includes('Jones &amp; Lee, Cats &amp; &lt;Dogs&gt; (2019)'), out);
            assert.ok(!/& |<Dogs>/.test(out));
        });

        it('citation keys of group-library items are found (My Library preferred)', async () => {
            const out = await DOCX.pandocToCitationsDirect('<w:p><w:r><w:t>[@doe2018]</w:t></w:r></w:p>');
            assert.equal(fieldData(out)[0].citationItems[0].uris[0], 'http://zotero.org/groups/12345/items/DOEGRP01');
        });
    });

    describe('placeholder parentheses (match ODF output)', () => {
        const display = xml => decode(xml.match(/fldCharType="separate"\/><\/w:r><w:r><w:t>([^<]*)<\/w:t>/)[1]);

        it('marker → citation placeholder is wrapped in parentheses', async () => {
            const out = await DOCX.markersToCitations('<w:p><w:r><w:t>{ | Smith, 2020 | | |zu:0:SMITH2020}</w:t></w:r></w:p>');
            assert.equal(display(out), '(Smith, 2020)');
            assert.equal(fieldData(out)[0].properties.formattedCitation, '(Smith, 2020)');
        });

        it('markers that already carry parentheses are not double-wrapped, and repeats are merged', async () => {
            const input = '<w:p><w:r><w:t>{ | (Smith 2020; Doe 2018) | | |zu:0:SMITH2020}{ | (Smith 2020; Doe 2018) | | |zg:12345:DOEGRP01}</w:t></w:r></w:p>';
            assert.equal(display(await DOCX.markersToCitations(input)), '(Smith 2020; Doe 2018)');
        });

        it('suppress-author marker → parenthesised placeholder without the dash', async () => {
            const out = await DOCX.markersToCitations('<w:p><w:r><w:t>{ | -Smith, 2020 | | |zu:0:SMITH2020}</w:t></w:r></w:p>');
            assert.equal(display(out), '(Smith, 2020)');
        });

        it('pandoc group → one pair of parentheses around all items', async () => {
            const out = await DOCX.pandocToCitationsDirect('<w:p><w:r><w:t xml:space="preserve">X [@smith2020; @doe2018].</w:t></w:r></w:p>');
            assert.equal(display(out), '(Smith, A Great Paper (2020); Doe, Group Paper (2018))');
        });
    });

    describe('pandoc curly-brace locators', () => {
        const cases = [
            ['[@smith2020, {pp. 33-35}]', '33-35', 'page'],
            ['[@smith2020, pp. 33-35]', '33-35', 'page'],
            ['[@smith2020{33-35}]', '33-35', 'page'],
            ['[@smith2020, {ii, A-D}]', 'ii, A-D', 'page'],
            ['[@smith2020, pp. {iv, vi-xi}]', 'iv, vi-xi', 'page'],
            ['[@smith2020, {ch. 3}]', '3', 'chapter'],
            ['[@smith2020, {1; 3}]', '1; 3', 'page'],
        ];
        for (const [pandoc, locator, label] of cases) {
            it(`${pandoc} → locator "${locator}", label "${label}"`, async () => {
                const out = await DOCX.pandocToCitationsDirect(`<w:p><w:r><w:t xml:space="preserve">Text ${pandoc} end.</w:t></w:r></w:p>`);
                const fields = fieldData(out);
                assert.equal(fields.length, 1, out);
                assert.equal(fields[0].citationItems[0].locator, locator);
                assert.equal(fields[0].citationItems[0].label, label);
                assert.ok(out.includes(' end.'));
            });
        }

        it('page range split across runs', async () => {
            const input = '<w:p><w:r><w:t xml:space="preserve">Text [@smith2020, {</w:t></w:r><w:r><w:t>33</w:t></w:r><w:r><w:t>–35}] end.</w:t></w:r></w:p>';
            const [data] = fieldData(await DOCX.pandocToCitationsDirect(input));
            assert.equal(data.citationItems[0].locator, '33–35');
        });
    });

    describe('Zotero citations → pandoc / markers', () => {
        const cd = {
            citationID: 'a1',
            properties: { formattedCitation: '(Smith &amp; Jones 2020, 33–35)', plainCitation: '(Smith & Jones 2020, 33–35)', noteIndex: 0 },
            citationItems: [{ id: 5, uris: ['http://zotero.org/users/local/abc/items/SMITH2020'], itemData: { id: 5, type: 'book', title: 'Cats & Dogs' }, locator: '33-35', label: 'page' }],
            schema: 'x',
        };

        for (const opts of [{}, { rPr: true }, { rPr: true, splitInstr: true }]) {
            const desc = JSON.stringify(opts);
            it(`→ pandoc, field runs ${desc}`, async () => {
                const out = await DOCX.citationsToPandoc(`<w:p><w:r><w:t xml:space="preserve">Text </w:t></w:r>${zoteroField(cd, '(Smith & Jones 2020, 33–35)', opts)}<w:r><w:t>.</w:t></w:r></w:p>`);
                assert.ok(out.includes('[@smith2020, p. 33-35]'), out);
                assert.ok(!out.includes('fldChar'));
                assert.ok(!out.includes('{'), 'must not produce scannable cite markers');
            });

            it(`→ markers, field runs ${desc}`, async () => {
                const out = await DOCX.citationsToMarkers(`<w:p>${zoteroField(cd, '(Smith & Jones 2020, 33–35)', opts)}</w:p>`);
                assert.ok(out.includes('{  | (Smith &amp; Jones 2020, 33–35) | p. 33-35 |  |zu:0:SMITH2020}'), out);
                assert.ok(!out.includes('fldChar'));
            });
        }

        it('non-numeric locator is braced so pandoc keeps it as a locator', async () => {
            const c = { citationItems: [{ uris: ['http://zotero.org/users/local/x/items/SMITH2020'], locator: 'ii, A-D', label: 'page' }], properties: {} };
            const out = await DOCX.citationsToPandoc(`<w:p>${zoteroField(c, 'x')}</w:p>`);
            assert.ok(out.includes('[@smith2020, p. {ii, A-D}]'), out);
        });

        it('item missing from library falls back to citation-key in itemData', async () => {
            const c = { citationItems: [{ uris: ['http://zotero.org/users/local/x/items/GONE'], itemData: { 'citation-key': 'gone2001' } }], properties: {} };
            const out = await DOCX.citationsToPandoc(`<w:p>${zoteroField(c, 'x')}</w:p>`);
            assert.ok(out.includes('[@gone2001]'), out);
        });

        it('pandoc round trip: {pp. 33-35} → field → [@smith2020, p. 33-35]', async () => {
            const fields = await DOCX.pandocToCitationsDirect('<w:p><w:r><w:t xml:space="preserve">X [@smith2020, {pp. 33-35}].</w:t></w:r></w:p>');
            const back = await DOCX.citationsToPandoc(fields);
            assert.ok(back.includes('[@smith2020, p. 33-35]'), back);
        });

        it('marker round trip: citation → marker → citation keeps locator and label', async () => {
            const c = { citationItems: [{ uris: ['http://zotero.org/users/local/testLocalKey/items/SMITH2020'], locator: '3', label: 'chapter' }], properties: { plainCitation: 'Smith' } };
            const markers = await DOCX.citationsToMarkers(`<w:p>${zoteroField(c, 'Smith')}</w:p>`);
            const [data] = fieldData(await DOCX.markersToCitations(markers));
            assert.equal(data.citationItems[0].locator, '3');
            assert.equal(data.citationItems[0].label, 'chapter');
        });
    });
});
