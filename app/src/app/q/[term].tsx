import { useLocalSearchParams } from 'expo-router';
import { SearchScreen } from '../index';

/** Deep link learninglanguage://q/<text> opens the dictionary with the search box pre-filled (also used by emulator tests). */
export default function Prefill() {
  const { term } = useLocalSearchParams<{ term: string }>();
  return <SearchScreen initialQuery={String(term ?? '')} />;
}
