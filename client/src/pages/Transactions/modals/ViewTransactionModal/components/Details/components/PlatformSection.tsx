import { useModuleTranslation } from '@lifeforge/localization'
import { Flex, Icon, MetadataRow, Text } from '@lifeforge/ui'

import { useWalletData } from '@/hooks/useWalletData'

import { useTransactionDetails } from '../TransactionDetailsContext'

function PlatformSection() {
  const transaction = useTransactionDetails()
  const { platformsQuery } = useWalletData()
  const { t } = useModuleTranslation()

  if (transaction.type === 'transfer') return null

  const platform = platformsQuery.data?.find(p => p.id === transaction.platform)

  if (!platform) return null

  return (
    <MetadataRow icon="tabler:building-store" label={t('inputs.platform')}>
      <Flex align="center" gap="xs">
        <Icon
          icon={platform.icon}
          size="1.5rem"
          style={{ color: platform.color }}
        />
        <Text>{platform.name}</Text>
      </Flex>
    </MetadataRow>
  )
}

export default PlatformSection
