import { TabPage } from '../src/TabPage';
import { labels } from '../src/labels';

export default function Screen() {
  return <TabPage title={labels().favorites} />;
}
