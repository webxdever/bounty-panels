// Every curator "move" is a ballot: build the sealed commonSalt for the panel, then open it.
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { write } from './chain'
import { freshSaltBoxes } from './panel'

type ProposeFn = 'proposeStartReview' | 'proposeQuestions' | 'proposeDecision' | 'proposeMilestoneReview' | 'proposeRole' | 'proposeParams' | 'proposePoll'

export function usePropose() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ fn, args }: { fn: ProposeFn; args: readonly unknown[] }) => {
      const saltBoxes = await freshSaltBoxes()
      return write(fn, [...args, saltBoxes])
    },
    onSuccess: () => qc.invalidateQueries(),
  })
}
