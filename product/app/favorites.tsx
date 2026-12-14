import { TabPage } from '../src/TabPage';
import { useLabels } from '../src/labels';

export default function Screen() {
  return <TabPage title={useLabels().favorites} testID="screen.favorites" />;
}
