import type { VocabLang, VocabLevel, VocabProfile } from "@read-frog/api-contract"
import type { ReactNode } from "react"
import { ORPCError } from "@orpc/client"
import { VOCAB_LEVELS } from "@read-frog/api-contract"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Button } from "@/components/ui/base-ui/button"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/base-ui/select"
import { Skeleton } from "@/components/ui/base-ui/skeleton"
import { openLogIn } from "@/components/user-account-menu/shared"
import { authClient } from "@/utils/auth/auth-client"
import {
  getLevelDescription,
  getLevelLabel,
  getVocabLanguageName,
  NOT_LEARNING,
} from "@/utils/difficult-words/levels"
import { i18n } from "@/utils/i18n"
import { sendMessage } from "@/utils/message"
import { orpc } from "@/utils/orpc/client"
import { ConfigItem } from "../../components/config-item"
import { ConfigSection } from "../../components/config-section"
import { SELECT_CONTENT_PROPS } from "../../components/select-content-props"

function errorCode(error: unknown): string | null {
  return error instanceof ORPCError ? error.code : null
}

/**
 * The reader's level in each language they have scanned, read from the
 * server, which keeps it with what they did with the words. Picking another
 * moves where the marking starts; the words already counted still count. A
 * language they are not learning has a row too, whether it ever had a level or
 * not; the server keeps the level it had, and lists it still.
 */
export function LevelsSection() {
  const { data: session, isPending: isSessionPending } = authClient.useSession()
  const isSignedIn = !!session?.user
  const queryClient = useQueryClient()

  const profilesQuery = useQuery(
    orpc.vocab.profiles.queryOptions({
      enabled: isSignedIn,
      retry: false,
      staleTime: 60_000,
      // A page may have asked, and been answered, since this one was last looked at.
      refetchOnWindowFocus: "always",
      meta: { suppressToast: true },
    }),
  )
  // Instead of a refetch still out, which may have been answered before the save and would put the
  // old choice back.
  const refetchProfiles = () =>
    void queryClient.invalidateQueries({ queryKey: orpc.vocab.profiles.queryKey() })
  const setLevel = useMutation(
    orpc.vocab.setLevel.mutationOptions({
      onSuccess: (profile) => {
        // The pages open judge the language again with it.
        void sendMessage("broadcastDifficultWordsLevel", { lang: profile.lang, v: profile.v })
        queryClient.setQueryData(
          orpc.vocab.profiles.queryKey(),
          (previous) =>
            previous && {
              profiles: [
                ...previous.profiles.filter((entry) => entry.lang !== profile.lang),
                profile,
              ],
              // A level ends "not learning".
              skipped: previous.skipped?.filter((lang) => lang !== profile.lang),
            },
        )
        refetchProfiles()
      },
      meta: { errorDescription: i18n.t("difficultWords.level.saveFailed") },
    }),
  )
  const setNotLearning = useMutation(
    orpc.vocab.setSkipped.mutationOptions({
      onSuccess: ({ skipped }, { lang }) => {
        // The pages open leave the language alone.
        void sendMessage("broadcastDifficultWordsNotLearning", { lang, skipped: true })
        queryClient.setQueryData(
          orpc.vocab.profiles.queryKey(),
          (previous) => previous && { ...previous, skipped },
        )
        refetchProfiles()
      },
      meta: { errorDescription: i18n.t("difficultWords.level.notSaved") },
    }),
  )

  const profiles = new Map(profilesQuery.data?.profiles.map((profile) => [profile.lang, profile]))
  const notLearning = new Set(profilesQuery.data?.skipped)
  // By language, as the server lists the levels: a row stays where it is whatever is picked in it.
  const languages = [...new Set([...profiles.keys(), ...notLearning])].sort()

  function renderContent() {
    if (isSessionPending || (isSignedIn && profilesQuery.isPending)) {
      return <Skeleton className="h-4 w-64" />
    }
    if (!isSignedIn || errorCode(profilesQuery.error) === "UNAUTHORIZED") {
      return (
        <div className="flex flex-col items-start gap-2.5">
          <Notice>{i18n.t("options.difficultWords.levels.loginRequired")}</Notice>
          <Button variant="outline" size="sm" onClick={openLogIn}>
            {i18n.t("account.login")}
          </Button>
        </div>
      )
    }
    if (errorCode(profilesQuery.error) === "VOCAB_BETA_RESTRICTED") {
      return <Notice>{i18n.t("difficultWords.restricted")}</Notice>
    }
    // A refetch that fails leaves the rows there are.
    if (!profilesQuery.data) {
      return <Notice>{i18n.t("options.difficultWords.levels.loadError")}</Notice>
    }
    if (languages.length === 0) {
      return <Notice>{i18n.t("options.difficultWords.levels.empty")}</Notice>
    }
    return null
  }

  const content = renderContent()

  return (
    <ConfigSection
      id="difficult-words-levels"
      title={i18n.t("options.difficultWords.levels.title")}
    >
      <ConfigItem
        orientation="vertical"
        description={i18n.t("options.difficultWords.levels.description")}
      >
        {content}
      </ConfigItem>
      {content === null &&
        languages.map((lang) => (
          <LevelItem
            key={lang}
            lang={lang}
            profile={notLearning.has(lang) ? null : profiles.get(lang)!}
            // One at a time: two saves out at once have no order on the server.
            disabled={setLevel.isPending || setNotLearning.isPending}
            onChange={(choice) =>
              choice === NOT_LEARNING
                ? setNotLearning.mutate({ lang, skipped: true })
                : setLevel.mutate({ lang, level: choice })
            }
          />
        ))}
    </ConfigSection>
  )
}

function LevelItem({
  lang,
  profile,
  disabled,
  onChange,
}: {
  lang: VocabLang
  /** `null` for a language the reader is not learning. */
  profile: VocabProfile | null
  disabled: boolean
  onChange: (choice: VocabLevel | typeof NOT_LEARNING) => void
}) {
  const languageName = getVocabLanguageName(lang)
  const notLearningHint = i18n.t("options.difficultWords.levels.notLearning")
  const value = profile?.level ?? NOT_LEARNING

  return (
    <ConfigItem
      id={`difficult-words-level-${lang}`}
      title={languageName}
      description={
        profile
          ? i18n.t("options.difficultWords.levels.known", [profile.thresholdRank.toLocaleString()])
          : notLearningHint
      }
    >
      <Select
        value={value}
        disabled={disabled}
        onValueChange={(choice) => {
          if (choice && choice !== value) onChange(choice)
        }}
      >
        <SelectTrigger size="sm" aria-label={i18n.t("difficultWords.level.title", [languageName])}>
          <SelectValue>
            {profile ? getLevelLabel(profile.level) : i18n.t("difficultWords.level.notLearning")}
          </SelectValue>
        </SelectTrigger>
        <SelectContent {...SELECT_CONTENT_PROPS} className="max-w-80">
          <SelectGroup>
            {VOCAB_LEVELS.map((level) => (
              <ChoiceItem
                key={level}
                value={level}
                label={getLevelLabel(level)}
                description={getLevelDescription(level)}
              />
            ))}
          </SelectGroup>
          <SelectSeparator />
          <SelectGroup>
            <ChoiceItem
              value={NOT_LEARNING}
              label={i18n.t("difficultWords.level.notLearning")}
              description={notLearningHint}
            />
          </SelectGroup>
        </SelectContent>
      </Select>
    </ConfigItem>
  )
}

function ChoiceItem({
  value,
  label,
  description,
}: {
  value: VocabLevel | typeof NOT_LEARNING
  label: string
  description: string
}) {
  return (
    <SelectItem value={value}>
      <span className="flex flex-col gap-0.5">
        <span className="font-medium">{label}</span>
        <span className="text-xs leading-relaxed text-pretty text-muted-foreground">
          {description}
        </span>
      </span>
    </SelectItem>
  )
}

function Notice({ children }: { children: ReactNode }) {
  return <p className="text-[13px] leading-[18px] text-muted-foreground">{children}</p>
}
