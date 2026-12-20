import { useModuleTranslation } from '@lifeforge/localization'
import { Flex, Icon, MetadataRow, Text } from '@lifeforge/ui'

import { useWalletData } from '@/hooks/useWalletData'

import { useTransactionDetails } from '../TransactionDetailsContext'

function CategorySection() {
  const transaction = useTransactionDetails()
  const { categoriesQuery } = useWalletData()
  const { t } = useModuleTranslation()

  if (transaction.type === 'transfer') return null

  const category = categoriesQuery.data?.find(
    c => c.id === transaction.category
  )

  if (!category) return null

  return (
    <MetadataRow icon="tabler:category" label={t('inputs.category')}>
      <Flex align="center" gap="xs">
        <Icon
          icon={category.icon}
          size="1.5rem"
          style={{ color: category.color }}
        />
        <Text>{category.name}</Text>
      </Flex>
    </MetadataRow>
  )
}

export default CategorySection
