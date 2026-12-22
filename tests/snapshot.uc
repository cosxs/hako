// Read the same native items as rpcd against an isolated test store.
import { cursor } from 'uci';
import { snapshot } from 'hako.editor';
import { read_items, load_document, DEVICE_FILE, profile_file } from 'hako.native';

const db = cursor(getenv('HAKO_CONFDIR'), getenv('HAKO_SAVEDIR'));
const name = ARGV[0] || 'default';
const state = snapshot(name, read_items(db, name, load_document(profile_file(name))),
  read_items(db, '@device', load_document(DEVICE_FILE)));
if (!ARGV[1]) print(state.revision);
else {
  const entry = filter(state.items, (item) => item.kind == ARGV[1] &&
    (!ARGV[2] || item.value.tag == ARGV[2] || item.extra.builtin == ARGV[2]))[0];
  if (!entry) die('No matching test item');
  print(entry.id);
}
