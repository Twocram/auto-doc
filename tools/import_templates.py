#!/usr/bin/env python3
"""Prepare the supplied Word files without rebuilding paragraphs, tables or styles."""
import argparse
import json
import re
import unicodedata
from pathlib import Path
from xml.dom.minidom import parseString
from zipfile import ZIP_DEFLATED, ZipFile

ROOT = Path(__file__).resolve().parents[1] / 'templates'
CATALOG = json.loads((ROOT / 'catalog.json').read_text(encoding='utf-8'))


def text(node):
    return ''.join(run_text(run) for run in node.getElementsByTagName('w:t'))


def run_text(run):
    return ''.join(child.data for child in run.childNodes)


def set_text(run, value):
    for child in list(run.childNodes):
        run.removeChild(child)
    run.appendChild(run.ownerDocument.createTextNode(value))
    if value != value.strip():
        run.setAttribute('xml:space', 'preserve')


def replace(paragraph, pattern, replacement):
    # A field can span several formatted Word runs. Keep the surrounding text and
    # write each placeholder in one run (also required by Apps Script replaceText).
    runs = paragraph.getElementsByTagName('w:t')
    spans = []
    offset = 0
    for run in runs:
        end = offset + len(run_text(run))
        spans.append((run, offset, end))
        offset = end
    for match in reversed(list(re.finditer(pattern, text(paragraph)))):
        start, end = match.span()
        for run, left, right in spans:
            if left < end and right > start and left != right:
                value = run_text(run)
                insertion = match.expand(replacement) if left <= start < right else ''
                set_text(run, value[:max(0, start - left)] + insertion + value[end - left:])


def contact_fields(document):
    for table in document.getElementsByTagName('w:tbl'):
        rows = [[cell for cell in row.childNodes if cell.nodeName == 'w:tc']
                for row in table.childNodes if row.nodeName == 'w:tr']
        if len(rows) != 3 or [text(c).casefold() for c in rows[0]][1:] != ['e-mail', 'мессенджер', 'телефон']:
            continue
        label, *cells = rows[-1]
        if text(label) != 'Исполнитель' or len(cells) != 3:
            continue
        for cell, key in zip(cells, ['executorEmail', 'executorMessenger', 'executorPhone']):
            paragraph, = cell.getElementsByTagName('w:p')
            current = text(paragraph)
            if current:
                replace(paragraph, re.escape(current), '{' + key + '}')
            else:
                run = document.createElement('w:r')
                value = document.createElement('w:t')
                run.appendChild(value)
                set_text(value, '{' + key + '}')
                paragraph.appendChild(run)
        return
    raise ValueError('Не найдена таблица контактов')


REQUISITES = {
    'Адрес': ('executorAddress', r': '),
    'Адрес регистрации': ('executorAddress', r': '),
    'ИНН': ('executorInn', r': '),
    'ОГРНИП': ('executorOgrnip', r': '),
    'КПП': ('executorKpp', r': '),
    'ОГРН': ('executorOgrn', r': '),
    'р/с': ('executorAccountOrDash', ' '),
    'в банке': ('executorBankNameOrDash', ' '),
    'БИК': ('executorBikOrDash', ' '),
    'к/с': ('executorCorrAccountOrDash', ' '),
    'ИНН банка': ('executorBankInnOrDash', r': '),
    'e-mail': ('executorEmailOrDash', r': '),
    'Телефон': ('executorPhoneOrDash', r': '),
}


def prepare(document, template_id):
    family, kind, buyer, executor = template_id.split('-')
    paragraphs = document.getElementsByTagName('w:p')
    original = [text(p) for p in paragraphs]
    heading = 'Приложение № ' if kind == 'appendix' else 'Договор № '
    assert original[0].startswith(heading), 'Не совпадает вид документа'
    customer_pref = 'Индивидуальный предприниматель Ерохнович' if buyer == 'ip' else 'Общество с ограниченной ответственностью «Рассвет.Диджитал»'
    assert original[original.index('Заказчик') + 1].startswith(customer_pref), 'Не совпадает тип заказчика'
    preamble = original[original.index('Исполнитель') + 1]
    assert {'ip': preamble.startswith('Индивидуальный предприниматель '),
            'llc': preamble.startswith('Общество с ограниченной ответственностью '),
            'sz': 'специальный налоговый режим' in preamble}[executor], 'Не совпадает тип исполнителя'

    appendix_start = 0 if kind == 'appendix' else original.index('Приложение № 1')
    service_blanks = iter(['{channelName}', '{price}'])
    for i, (paragraph, value) in enumerate(zip(paragraphs, original)):
        sub = lambda pattern, replacement: replace(paragraph, pattern, replacement)
        if value.startswith('Договор № '):
            sub(r' № .+$', ' № {contractNumber}')
        if value == 'Приложение № [№]':
            sub(r'\[№\]', '{applicationNumber}')
        if value.startswith('к Договору № '):
            sub(r' № .+$', ' № {contractNumber} от {contractDateWords}')
        if value.startswith('г. Москва'):
            sub(r'(?<=Москва).+$', '{applicationDateWords}' if i >= appendix_start else '{contractDateWords}')

        if re.match(r'Общество с ограниченной ответственностью «(?:_+|\[название\])»', value):
            sub(r'^.+?(,?)$', r'{executorCompanyFull}, в лице {executorRepresentative}, действующего на основании {executorAuthority}\1')
        sub(r'(?<=ООО )«(?:_+|\[название\])»$', '{executorCompanyName}')
        sub(r'_{2,} \(ФИО\)|\[ФИО Исполнителя\]', '{executorNameOnly}')
        sub(r'_{2,} (?:\(должность\)|\[должность\])', '{executorSignerTitle}')
        sub(r'(?<=/ )(?:ФИО|\[ФИО\])(?= /)|\[Фамилия И\. О\.\]', '{executorShort}')

        if i < appendix_start:
            for label, (key, sep) in REQUISITES.items():
                sub(r'(?i)(?<=^' + re.escape(label) + sep + r')(?:_+|\[[^\]]+\])$', '{' + key + '}')
            if value.startswith('Паспорт'):
                sub(r': .+$', ': {executorPassport}')
            continue

        if value == '_________':
            sub(r'^_+$', next(service_blanks))
        sub(r'(?<=интересах )_+', '{clientFull} (ИНН {clientInn}, ОГРН {clientOgrn}), в рамках проекта «{project}»')
        sub(r'(?<=Telegram )_+', '«{channelName}»{channelLinkSuffix}')
        sub(r'^00\.00\.00$|\[дата\]|\[ДД\.ММ\.ГГГГ\]', '{placementDate}')
        sub(r'^с 00\.00\.00 .+$', '{placementPeriod}')
        sub(r'^30 дней$', '{placementDuration}')
        sub(r'\[Название аккаунта/канала\]', '{channelDisplay}')
        sub(r'\[аккаунте/канале\]', 'канале «{channelName}»')
        sub(r'(?<=Рекламодатель – )ООО «_+»', '{clientShort}')
        sub(r'(?<=ОГРН: )_+(?=;)', '{clientOgrn}')
        sub(r'(?<=ИНН: )_+(?=\.)', '{clientInn}')
        sub(r'(?<=информации в ОРД принимает на себя )Заказчик(?=\.$)', '{ordParty}')
        sub(r'(?<=составляет )_+ \(_+\)|\[сумма цифрами\] \(\[сумма прописью\]\)', '{price} ({priceWords})')
        sub(r'^\[сумма\]$', '{price}')
        sub(r'(?<=Стоимость услуг )\[не облагается НДС .+\]\.$', '{vatClause}')

    contact_fields(document)
    for paragraph in paragraphs:
        remaining = re.sub(r'_{2,} (?:/ )?(?:Ерохнович|\{executorShort\})', '', text(paragraph))
        if re.search(r'_{2,}|00\.00\.00|\[[^\]]+\]', remaining):
            raise ValueError(f'Осталось незаполненное поле: {remaining}')


def convert(source, destination, template_id):
    with ZipFile(source) as original:
        document = parseString(original.read('word/document.xml'))
        prepare(document, template_id)
        for tag in ['commentRangeStart', 'commentRangeEnd', 'commentReference', 'highlight']:
            for node in list(document.getElementsByTagName('w:' + tag)):
                node.parentNode.removeChild(node)
        with ZipFile(destination, 'w', ZIP_DEFLATED) as result:
            for file in original.namelist():
                if re.fullmatch(r'word/comments\w*\.xml', file):
                    continue
                content = original.read(file)
                if file == 'word/document.xml':
                    content = document.toxml(encoding='utf-8')
                elif file in ['[Content_Types].xml', 'word/_rels/document.xml.rels']:
                    xml = parseString(content)
                    for node in list(xml.documentElement.childNodes):
                        if node.nodeType == node.ELEMENT_NODE and re.search(r'comments\w*(?:\.xml)?$', node.getAttribute('PartName') or node.getAttribute('Type')):
                            node.parentNode.removeChild(node)
                    content = xml.toxml(encoding='utf-8')
                result.writestr(original.getinfo(file), content, compress_type=ZIP_DEFLATED)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source_dir', type=Path)
    args = parser.parse_args()
    sources = {unicodedata.normalize('NFC', p.name): p for p in args.source_dir.glob('*.docx')}
    destination = ROOT / 'v2'
    destination.mkdir(exist_ok=True)
    for template_id, filename in CATALOG.items():
        path = sources.get(filename)
        if path is None:
            parser.error(f'Не найден исходник: {filename}')
        convert(path, destination / f'{template_id}.docx', template_id)
    print(f'Подготовлено {len(CATALOG)} шаблона в {destination}')


if __name__ == '__main__':
    main()
