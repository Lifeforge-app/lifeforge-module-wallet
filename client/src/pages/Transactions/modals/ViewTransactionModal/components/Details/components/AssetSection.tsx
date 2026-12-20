import { useModuleTranslation } from '@lifeforge/localization'
import { Box, Flex, Icon, MetadataRow, Text } from '@lifeforge/ui'

import { useWalletData } from '@/hooks/useWalletData'

import { useTransactionDetails } from '../TransactionDetailsContext'

function AssetSection() {
  const transaction = useTransactionDetails()
  const { assetsQuery } = useWalletData()
  const { t } = useModuleTranslation()

  if (transaction.type === 'transfer') {
    const fromAsset = assetsQuery.data?.find(a => a.id === transaction.from)

    const toAsset = assetsQuery.data?.find(a => a.id === transaction.to)

    return (
      <MetadataRow icon="tabler:exchange" label={t('inputs.asset')}>
        <Flex align="center" gap="xs" minWidth="0">
          <Flex align="center" gap="xs">
            <Icon icon={fromAsset!.icon} size="1.5rem" />
            <Box asChild maxWidth="24rem">
              <Text truncate>{fromAsset!.name}</Text>
            </Box>
          </Flex>
          <Icon color="muted" icon="tabler:arrow-right" size="1.5rem" />
          <Flex align="center" gap="xs">
            <Icon icon={toAsset!.icon} size="1.5rem" />
            <Box asChild maxWidth="24rem">
              <Text truncate>{toAsset!.name}</Text>
            </Box>
          </Flex>
        </Flex>
      </MetadataRow>
    )
  }

  const asset = assetsQuery.data?.find(a => a.id === transaction.asset)

  return (
    <MetadataRow icon="tabler:wallet" label={t('inputs.asset')}>
      <Flex align="center" gap="xs">
        <Icon icon={asset!.icon} size="1.5rem" />
        <Box asChild maxWidth="24rem">
          <Text truncate>{asset!.name}</Text>
        </Box>
      </Flex>
    </MetadataRow>
  )
}

export default AssetSection
