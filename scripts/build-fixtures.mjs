#!/usr/bin/env node
// Writes the fixtures whose exact bytes matter (encoding, BOM, line endings, empty file).
// Hand-authored content, deterministic output: running this again rewrites identical bytes.
import { writeFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(fileURLToPath(new URL('../', import.meta.url)))
const FIXTURES = join(ROOT, 'fixtures')

const ascii = (text) => Buffer.from(text, 'latin1')
const utf8 = (text) => Buffer.from(text, 'utf8')

const FILES = new Map([
  ['lf.csv', utf8('id,name\n1,A\n2,B\n')],
  ['crlf.csv', utf8('id,name\r\n1,A\r\n2,B\r\n')],
  ['no-trailing-newline.csv', utf8('id,name\n1,A\n2,B')],
  ['utf8-bom.csv', Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), utf8('id,name\n1,Ada\n')])],
  [
    'windows-1252.csv',
    Buffer.concat([
      ascii('id,city\n1,Z'),
      Buffer.from([0xfc]),
      ascii('rich\n2,Caf'),
      Buffer.from([0xe9]),
      ascii('\n'),
    ]),
  ],
  ['empty-file.csv', Buffer.alloc(0)],
  [
    'whitespace-variants.csv',
    utf8(
      [
        'id,name,note',
        ' 00123 ,  Ada Lovelace  ,  padded  ',
        '"00456","\tTabbed Name\t","tab\tinside"',
        '" 00789 ","\u00A0Zo\u00EB\u00A0","\u00A0NBSP around\u00A0"',
        '"00111","Multi\nLine ","note "',
        '00002,\u200B,zero width space only',
        '\u200B,\u200B,\u200B',
        '00123,Clean Row,clean',
        '',
      ].join('\n'),
    ),
  ],
  [
    'empty-rows-variants.csv',
    utf8(
      [
        'id,name,note',
        '',
        ',,',
        ' , , ',
        '""',
        '42,,',
        '7,Ada,',
        '8,Grace,note',
        '',
      ].join('\n'),
    ),
  ],
  [
    'duplicates-variants.csv',
    utf8(
      [
        'id,name,city,left,right',
        '1,Ada,London,a,b',
        '1,Ada,London,a,b',
        '2,ada,Paris,c,d',
        '3," Ada ",London,e,f',
        '4,Ada,London,g,h',
        '5,Grace,Oslo,"a,b",c',
        '6,Grace,Bergen,a,"b,c"',
        ',,,,',
        ',,,,',
        '007,Ada,London,a,b',
        '7,Ada,London,a,b',
        '',
      ].join('\n'),
    ),
  ],
  [
    'export-edge-cases.csv',
    utf8(
      [
        'id,note,detail,value',
        '001,"alpha, beta; gamma","say ""hi""",-12.5',
        '002,"line one\nline two",plain,+234 803 000 0000',
        '003,"line A\r\nline B"," padded ",+5',
        '004,=1+2,@SUM(A1),-3',
        '005,José 李,😀,',
        '006,,plain,',
        '007,-2+3,+1-1,-A1',
        '008,"tab\tinside"," leading","trailing "',
        '',
      ].join('\n'),
    ),
  ],
  [
    'missing-variants.csv',
    utf8(
      [
        'id,name,email,note',
        '001,," Ada ",',
        '002,Ada,,',
        '003,Grace,grace@example.com,"   "',
        '004," ",,',
        '005,,,',
        '006,Ada,ada@example.com,note',
        '007,Ada,,note',
        '008,Ada," ",note',
        '009,Ada,,"   "',
        '010,,ada@example.com,',
        '',
      ].join('\n'),
    ),
  ],
])

for (const [name, bytes] of FILES) {
  writeFileSync(join(FIXTURES, name), bytes)
  console.log(`wrote ${relative(ROOT, join(FIXTURES, name))} (${bytes.length} bytes)`)
}
