import { useModuleTranslation } from '@lifeforge/localization'
import { Flex, MetadataRow, TagChip } from '@lifeforge/ui'

import { useWalletData } from '@/hooks/useWalletData'

import { useTransactionDetails } from '../TransactionDetailsContext'

function LedgerSection() {
  const transaction = useTransactionDetails()
  const { ledgersQuery } = useWalletData()
  const { t } = useModuleTranslation()

  if (transaction.type === 'transfer') return null

  const ledger = ledgersQuery.data?.filter(l =>
    transaction.ledgers.includes(l.id)
  )

  if (!ledger || ledger.length === 0) return null

  return (
    <MetadataRow icon="tabler:book" label={t('inputs.ledger')}>
      <Flex gap="sm" justify={{ sm: 'end' }} wrap="wrap">
        {ledger.map(ledgerItem => (
          <TagChip
            key={ledgerItem.id}
            color={ledgerItem.color}
            icon={ledgerItem.icon}
            label={ledgerItem.name}
          />
        ))}
      </Flex>
    </MetadataRow>
  )
}

export default LedgerSection
