import { describe, expect, it } from 'vitest'
import { lessonNoteTitle } from '../course-navigation'
import { ALGO_COURSE } from '../copy'

describe('course navigation and note context', () => {
  it('uses the algorithm note category for either algorithm identity and leaves basic lessons separate', () => {
    expect(lessonNoteTitle({ id: 'algo-s013', title: 'T' })).toBe(ALGO_COURSE.noteTitle('T'))
    expect(lessonNoteTitle({ id: 'future-id', title: 'T', category: 'algo' })).toBe(ALGO_COURSE.noteTitle('T'))
    expect(lessonNoteTitle({ id: 'common-01', title: 'T' })).toBe(ALGO_COURSE.lessonNoteTitle('T'))
  })
})
