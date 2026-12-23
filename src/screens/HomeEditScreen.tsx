
import { ScrollView } from 'react-native';
import { useContentInsets } from '../components/FloatingDock';
import { PageHeader } from '../components/SettingsUI';
import { useT } from '../i18n';
import { EditHome } from './HomeScreen';

// Settings → Edit Home (moved off the Home screen, Tyson 06/12): show / hide and reorder Home's sections
export function HomeEditScreen() {
  const t = useT();
  const pad = useContentInsets();
  return (
    <ScrollView
      showsVerticalScrollIndicator={false}
      contentContainerStyle={{ paddingTop: pad.top + 8, paddingBottom: pad.bottom + pad.endPadding, paddingHorizontal: 16, width: '100%', maxWidth: 560, alignSelf: 'center' }}
    >
      <PageHeader title={t('home.edit.title')} />
      <EditHome />
    </ScrollView>
  );
}
