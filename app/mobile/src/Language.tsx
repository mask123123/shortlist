import { createContext, useContext, useMemo, useState, type ReactNode } from 'react'
import { Alert, Modal, Pressable, ScrollView, View } from 'react-native'
import Feather from '@expo/vector-icons/Feather'
import { useLocales } from 'expo-localization'
import { File, Paths } from 'expo-file-system'
import { catalogEnglish } from './catalogEnglish'
import {
  dayText,
  preferenceFrom,
  quantity,
  resolveLocale,
  translate,
  type Locale,
  type LanguagePreference,
} from './i18n'
import { Action, IconAction, Label, theme as s, usePalette } from './ui'

const preferenceFile = () => new File(Paths.document, 'shortlist-language.txt')
function readPreference(): LanguagePreference {
  try {
    const file = preferenceFile()
    return preferenceFrom(file.exists ? file.textSync() : null)
  } catch {
    return 'auto'
  }
}
function language(
  locale: Locale,
  preference: LanguagePreference,
  choose: (value: LanguagePreference) => void,
) {
  return {
    locale,
    preference,
    choose,
    t: (key: string) => translate(locale, key),
    catalog: (text: string) => (locale === 'en' ? catalogEnglish(text) : text),
    day: (value: string) => dayText(locale, value),
    count: (kind: Parameters<typeof quantity>[1], n: number) => quantity(locale, kind, n),
  }
}
const LanguageContext = createContext<ReturnType<typeof language> | null>(null)
export function useLanguage() {
  const context = useContext(LanguageContext)
  if (!context) throw Error('Missing LanguageProvider')
  return context
}

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [preference, setPreference] = useState(readPreference)
  const system = useLocales()[0].languageTag
  const value = useMemo(
    () =>
      language(resolveLocale(preference, system), preference, (next) => {
        setPreference(next)
        try {
          const file = preferenceFile()
          if (!file.exists) file.create()
          file.writeSync(next)
        } catch {
          Alert.alert(translate(resolveLocale(next, system), '已切换语言，但无法保存到此设备。'))
        }
      }),
    [preference, system],
  )
  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>
}

export function LanguageButton({ compact = false }: { compact?: boolean }) {
  const c = usePalette()
  const [open, setOpen] = useState(false)
  const { t, preference, choose } = useLanguage()
  const names: Record<LanguagePreference, string> = {
    auto: t('跟随系统'),
    'zh-CN': '简体中文',
    en: 'English',
  }
  const title = '语言 / Language'
  const close = () => setOpen(false)
  return (
    <>
      {compact ? (
        <IconAction
          text={title + ' · ' + names[preference]}
          icon="globe"
          onPress={() => setOpen(true)}
        />
      ) : (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={title + ' · ' + names[preference]}
          style={[s.row, { minHeight: 44, paddingHorizontal: 8, borderRadius: 12 }]}
          onPress={() => setOpen(true)}
        >
          <Feather name="globe" size={17} color={c.accent} />
          <Label color="accent" style={s.small}>
            {title}
          </Label>
        </Pressable>
      )}
      <Modal visible={open} transparent animationType="fade" onRequestClose={close}>
        <View
          style={[
            s.flex,
            {
              backgroundColor: c.scrim,
              padding: 22,
              alignItems: 'center',
              justifyContent: 'center',
            },
          ]}
        >
          <View
            accessibilityViewIsModal
            style={[
              s.card,
              { width: '100%', maxWidth: 400, maxHeight: '85%', backgroundColor: c.paper },
            ]}
          >
            <Label style={s.h2}>{title}</Label>
            <ScrollView style={{ flexGrow: 0 }}>
              {(Object.keys(names) as LanguagePreference[]).map((key) => (
                <Pressable
                  accessibilityRole="radio"
                  accessibilityState={{ checked: preference === key }}
                  key={key}
                  onPress={() => {
                    choose(key)
                    close()
                  }}
                  style={[
                    s.between,
                    {
                      minHeight: 50,
                      borderRadius: 12,
                      padding: 12,
                      backgroundColor: preference === key ? c.tint : c.paper,
                    },
                  ]}
                >
                  <Label color={preference === key ? 'accent' : 'ink'}>{names[key]}</Label>
                  {preference === key && <Feather name="check" size={19} color={c.accent} />}
                </Pressable>
              ))}
            </ScrollView>
            <Action text={t('取消')} onPress={close} />
          </View>
        </View>
      </Modal>
    </>
  )
}
