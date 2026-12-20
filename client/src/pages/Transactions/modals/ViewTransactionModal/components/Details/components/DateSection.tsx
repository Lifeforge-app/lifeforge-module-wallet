import dayjs from 'dayjs'

import { useModuleTranslation } from '@lifeforge/localization'
import { MetadataRow, Text } from '@lifeforge/ui'

import { useTransactionDetails } from '../TransactionDetailsContext'

function DateSection() {
  const transaction = useTransactionDetails()
  const { t } = useModuleTranslation()

  return (
    <MetadataRow icon="tabler:calendar" label={t('inputs.date')}>
      <Text align={{ sm: 'right' }}>
        {dayjs(transaction.date).format('ddd, D MMM YYYY')}
      </Text>
    </MetadataRow>
  )
}

export default DateSection
