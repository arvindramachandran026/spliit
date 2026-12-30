import { CategoryIcon } from '@/app/groups/[groupId]/expenses/category-icon'
import { CategoryName } from '@/components/category-name'
import { Button, ButtonProps } from '@/components/ui/button'
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command'
import { Drawer, DrawerContent, DrawerTrigger } from '@/components/ui/drawer'
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover'
import {
  CATEGORY_NAME_MAX,
  CategoryInfo,
  categoryNameSchema,
  CUSTOM_GROUPING,
  getCategoryLabel,
  getCategoryNameKey,
  getGroupingLabel,
  getTitleWords,
  MAX_CUSTOM_CATEGORIES,
} from '@/lib/categories'
import { useMediaQuery } from '@/lib/hooks'
import { cn } from '@/lib/utils'
import { trpc } from '@/trpc/client'
import { ChevronDown, Loader2, Plus } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { forwardRef, ReactNode, useEffect, useRef, useState } from 'react'

type Props = {
  /** The group categories can be added for. */
  group: { id: string; name: string }
  /** The built-in categories, and those the group added. */
  categories: CategoryInfo[]
  /** Also called with `defaultValue`, on mount and whenever it changes. */
  onValueChange: (categoryId: CategoryInfo['id']) => void
  /** Called only when the user picks a category, even the current one. */
  onUserPick?: (categoryId: CategoryInfo['id']) => void
  /** Category ID to be selected by default. Overwriting this value will update current selection, too. */
  defaultValue: CategoryInfo['id']
  isLoading: boolean
} & Pick<ButtonProps, 'id' | 'aria-describedby' | 'aria-invalid'>

export function CategorySelector({
  group,
  categories,
  onValueChange,
  onUserPick,
  defaultValue,
  isLoading,
  ...buttonProps
}: Props) {
  const [open, setOpen] = useState(false)
  const [value, setValue] = useState<number>(defaultValue)
  const t = useTranslations('Categories')
  const isDesktop = useMediaQuery('(min-width: 768px)')

  // allow overwriting currently selected category from outside
  useEffect(() => {
    setValue(defaultValue)
    onValueChange(defaultValue)
  }, [defaultValue])

  // Another member may just have added the category: load it.
  const utils = trpc.useUtils()
  const isKnown = categories.some((category) => category.id === value)
  useEffect(() => {
    if (!isKnown) utils.categories.list.invalidate({ groupId: group.id })
  }, [isKnown, utils, group.id])

  // Always sent, even if the browser thinks it is offline: it would otherwise
  // stay pending, and the user would not be told.
  const creation = trpc.categories.create.useMutation({ networkMode: 'always' })
  /** The name being added, unless the user has picked something else since. */
  const addingName = useRef<string | null>(null)

  const add = async (name: string) => {
    if (addingName.current !== null) return
    addingName.current = name
    try {
      const { category } = await creation.mutateAsync({
        groupId: group.id,
        name,
      })
      // A list requested before would not have the new category.
      await utils.categories.list.cancel({ groupId: group.id })
      utils.categories.list.setData({ groupId: group.id }, (data) =>
        data && !data.categories.some(({ id }) => id === category.id)
          ? { categories: [...data.categories, category] }
          : data,
      )
      if (addingName.current === name) pick(category.id)
    } catch {
      // Shown by the picker, or below the button if it was closed meanwhile.
      if (addingName.current === name) addingName.current = null
    }
  }

  const pick = (id: CategoryInfo['id']) => {
    addingName.current = null
    setValue(id)
    onValueChange(id)
    onUserPick?.(id)
    setOpen(false)
  }

  const selectedCategory =
    categories.find((category) => category.id === value) ?? categories[0]

  const error = creation.isError && (
    <p role="alert" className="px-3 py-2 text-sm text-destructive">
      {creation.error.data?.code === 'PRECONDITION_FAILED'
        ? t('addLimit', { max: MAX_CUSTOM_CATEGORIES })
        : t('addError')}
    </p>
  )
  const command = (
    <CategoryCommand
      groupName={group.name}
      categories={categories}
      onValueChange={pick}
      onAdd={add}
      isAdding={creation.isPending}
      error={error}
      onSearchChange={() => creation.isError && creation.reset()}
    />
  )

  if (isDesktop) {
    return (
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <CategoryButton
            {...buttonProps}
            category={selectedCategory}
            open={open}
            isLoading={isLoading}
          />
        </PopoverTrigger>
        <PopoverContent className="p-0" align="start">
          {command}
        </PopoverContent>
        {!open && error}
      </Popover>
    )
  }

  return (
    <Drawer open={open} onOpenChange={setOpen}>
      <DrawerTrigger asChild>
        <CategoryButton
          {...buttonProps}
          category={selectedCategory}
          open={open}
          isLoading={isLoading}
        />
      </DrawerTrigger>
      <DrawerContent className="p-0">{command}</DrawerContent>
      {!open && error}
    </Drawer>
  )
}

function CategoryCommand({
  groupName,
  categories,
  onValueChange,
  onAdd,
  isAdding,
  error,
  onSearchChange,
}: {
  groupName: string
  categories: CategoryInfo[]
  onValueChange: (categoryId: CategoryInfo['id']) => void
  onAdd: (name: string) => void
  isAdding: boolean
  error: ReactNode
  onSearchChange: () => void
}) {
  const t = useTranslations('Categories')
  const [search, setSearch] = useState('')
  const nameToAdd = getNameToAdd(search, categories, t)
  const isTooLong = [...search.trim()].length > CATEGORY_NAME_MAX
  const isolated = (chunks: ReactNode) => <bdi>{chunks}</bdi>

  const categoriesByGroup = categories.reduce<Record<string, CategoryInfo[]>>(
    (acc, category) => ({
      ...acc,
      [category.grouping]: [...(acc[category.grouping] ?? []), category],
    }),
    {},
  )

  return (
    <Command>
      <CommandInput
        placeholder={t('search')}
        className="text-base"
        onValueChange={(value) => {
          setSearch(value)
          onSearchChange()
        }}
      />
      <CommandList>
        <CommandEmpty
          className={cn(
            'text-sm',
            nameToAdd
              ? 'px-3 py-2.5 text-muted-foreground'
              : 'px-3 py-6 text-center',
          )}
        >
          {isTooLong
            ? t('nameTooLong', { max: CATEGORY_NAME_MAX })
            : t('noCategory')}
        </CommandEmpty>
        {Object.entries(categoriesByGroup).map(
          ([group, groupCategories], index) => (
            <CommandGroup key={index} heading={getGroupingLabel(group, t)}>
              {groupCategories.map((category) => (
                <CommandItem
                  key={category.id}
                  value={`${category.id} ${getGroupingLabel(
                    category.grouping,
                    t,
                  )} ${getCategoryLabel(category, t)}`}
                  onSelect={(currentValue) => {
                    const id = Number(currentValue.split(' ')[0])
                    onValueChange(id)
                  }}
                >
                  <CategoryLabel category={category} />
                </CommandItem>
              ))}
            </CommandGroup>
          ),
        )}
        {nameToAdd && (
          <CommandItem
            // Mounted anew for each search, as cmdk moves the groups it finds
            // to the end of the list: this must come last, so that Enter picks
            // a category rather than adds one whenever there is any.
            key={search}
            value="add"
            forceMount
            disabled={isAdding}
            onSelect={() => onAdd(nameToAdd)}
            className="gap-3 rounded-none border-t px-3 py-2.5 font-medium"
          >
            {isAdding ? (
              <Loader2 className="h-4 w-4 shrink-0 animate-spin" />
            ) : (
              <Plus className="h-4 w-4 shrink-0" />
            )}
            <span className="min-w-0 break-words">
              {t.rich('add', { name: nameToAdd, isolated })}
            </span>
          </CommandItem>
        )}
      </CommandList>
      {nameToAdd && !error && (
        <p className="break-words border-t px-3 py-2 text-xs text-muted-foreground">
          {t.rich('addDescription', {
            group: groupName,
            name: nameToAdd,
            isolated,
          })}
        </p>
      )}
      {error}
    </Command>
  )
}

/**
 * The name of the category to offer to add for what was searched, or null if it
 * is not a valid one, or if a word of some category or heading starts with it.
 *
 * What the list shows does not tell, as its search is loose: "Tea" also finds
 * "Entertainment".
 */
function getNameToAdd(
  search: string,
  categories: CategoryInfo[],
  t: (key: string) => string,
): string | null {
  const name = categoryNameSchema.safeParse(search)
  if (!name.success) return null

  const words = getTitleWords(name.data).join(' ')
  const isFoundIn = (text: string) =>
    words
      ? ` ${getTitleWords(text).join(' ')}`.includes(` ${words}`)
      : getCategoryNameKey(text) === getCategoryNameKey(name.data)
  const isFound = categories.some(
    (category) =>
      isFoundIn(getCategoryLabel(category, t)) ||
      (category.grouping !== CUSTOM_GROUPING &&
        isFoundIn(getGroupingLabel(category.grouping, t))),
  )
  return isFound ? null : name.data
}

type CategoryButtonProps = {
  category: CategoryInfo
  open: boolean
  isLoading: boolean
}
const CategoryButton = forwardRef<HTMLButtonElement, CategoryButtonProps>(
  (
    { category, open, isLoading, ...props }: ButtonProps & CategoryButtonProps,
    ref,
  ) => {
    const iconClassName = 'ml-2 h-4 w-4 shrink-0 opacity-50'
    return (
      <Button
        variant="outline"
        role="combobox"
        aria-expanded={open}
        className="flex w-full justify-between"
        ref={ref}
        {...props}
      >
        <CategoryLabel category={category} />
        {isLoading ? (
          <Loader2 className={`animate-spin ${iconClassName}`} />
        ) : (
          <ChevronDown className={iconClassName} />
        )}
      </Button>
    )
  },
)
CategoryButton.displayName = 'CategoryButton'

function CategoryLabel({ category }: { category: CategoryInfo }) {
  return (
    <div className="flex min-w-0 items-center gap-3">
      <CategoryIcon category={category} className="w-4 h-4 shrink-0" />
      <CategoryName category={category} className="truncate" />
    </div>
  )
}
