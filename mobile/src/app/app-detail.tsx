import { useLocalSearchParams } from 'expo-router';

import { AppDetail, UnknownApps } from '../ui/soft/AppDetail';

/** One app (?id=bundle ID), or without an ID the tracker lookups no app is known for. */
export default function AppDetailScreen() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  return id ? <AppDetail id={id} /> : <UnknownApps />;
}
