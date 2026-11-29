// Passe de pontuação da legenda automática: um modelo só pontua, e a saída é
// conferida palavra a palavra contra o original. Nenhuma palavra muda, some
// ou aparece, qualquer que seja a resposta do modelo.
use std::future::Future;

use super::captions::{merge_loose_punctuation, TimedWord};
use super::sidecar::{JobCtx, JobError};
use super::summarize;

const WINDOW_WORDS: usize = 1200;
// Parte das palavras que tem de conferir com o original: as de uma janela do
// passe, ou as de um pedaço da transcrição com tempo (transcribe.rs).
pub(crate) const MIN_ALIGNED_PERCENT: usize = 90;
const WINDOW_ATTEMPTS: usize = 2;
const TOO_MANY_CHANGES: &str = "The model changed too many words.";
const EMPTY_ANSWER: &str = "The model returned an empty answer.";

fn system_prompt(language: &str) -> String {
    format!(
        "You restore punctuation and capitalization in a speech transcript. The language of the \
         transcript has the code \"{}\". Return exactly the same words, in the same order. Do not add, \
         remove, translate or correct any word. Only add punctuation marks and capital letters. Output \
         only the text.",
        language
    )
}

// Minúsculas, só letras e dígitos: o que tem de ser igual para a palavra conferir.
fn normalize(word: &str) -> String {
    word.chars()
        .filter(|c| c.is_alphanumeric())
        .flat_map(char::to_lowercase)
        .collect()
}

// Pares (índice em `a`, índice em `b`) da maior subsequência comum.
fn common_subsequence(a: &[String], b: &[String]) -> Vec<(usize, usize)> {
    let width = b.len() + 1;
    // lengths[i * width + j]: tamanho da subsequência comum de a[i..] e b[j..].
    let mut lengths = vec![0u32; (a.len() + 1) * width];
    for i in (0..a.len()).rev() {
        for j in (0..b.len()).rev() {
            lengths[i * width + j] = if !a[i].is_empty() && a[i] == b[j] {
                lengths[(i + 1) * width + j + 1] + 1
            } else {
                lengths[(i + 1) * width + j].max(lengths[i * width + j + 1])
            };
        }
    }
    let mut pairs = Vec::new();
    let (mut i, mut j) = (0, 0);
    while i < a.len() && j < b.len() {
        if !a[i].is_empty() && a[i] == b[j] {
            pairs.push((i, j));
            i += 1;
            j += 1;
        } else if lengths[(i + 1) * width + j] >= lengths[i * width + j + 1] {
            i += 1;
        } else {
            j += 1;
        }
    }
    pairs
}

// Devolve uma lista do tamanho da original: a palavra que confere com a saída
// do modelo recebe o texto dele (pontuação e maiúscula); a que não confere
// fica como veio. O segundo valor é o número de palavras que conferiram.
pub(crate) fn apply_punctuation(original: &[String], model_output: &str) -> (Vec<String>, usize) {
    let output = merge_loose_punctuation(
        model_output
            .split_whitespace()
            // Ênfase de Markdown não é pontuação: sai antes de conferir.
            .map(|word| word.replace(['*', '_', '`'], ""))
            .filter(|word| !word.is_empty())
            .collect(),
    );
    let mut result = original.to_vec();
    // Mais que o dobro das palavras não é o mesmo texto: nem compara.
    if output.len() > original.len() * 2 {
        return (result, 0);
    }
    let original_keys: Vec<String> = original.iter().map(|w| normalize(w)).collect();
    let output_keys: Vec<String> = output.iter().map(|w| normalize(w)).collect();
    let pairs = common_subsequence(&original_keys, &output_keys);
    for (i, j) in &pairs {
        result[*i] = output[*j].clone();
    }
    (result, pairs.len())
}

// Frase da falha da chamada: a primeira linha da mensagem. A resposta vazia
// tem frase própria, porque a do Mincer fala em modelo de resumo.
fn failure_note(message: &str) -> String {
    if message == summarize::NO_CONTENT {
        return EMPTY_ANSWER.to_string();
    }
    message.lines().next().unwrap_or_default().to_string()
}

// Pontua janela a janela, em sequência. `ask` recebe o índice e o texto da
// janela e devolve a resposta do modelo. Uma janela que não confere ganha uma
// nova tentativa; se falhar de novo, ou se a chamada der erro, o passe inteiro
// é descartado (`Ok(Err(frase))`).
async fn punctuate_windows<F, Fut>(
    original: &[String],
    mut ask: F,
) -> Result<Result<Vec<String>, String>, JobError>
where
    F: FnMut(usize, String) -> Fut,
    Fut: Future<Output = Result<String, JobError>>,
{
    let mut punctuated = Vec::with_capacity(original.len());
    for (index, window) in original.chunks(WINDOW_WORDS).enumerate() {
        let mut accepted = None;
        for _ in 0..WINDOW_ATTEMPTS {
            let output = match ask(index, window.join(" ")).await {
                Ok(output) => output,
                Err(JobError::Cancelled) => return Err(JobError::Cancelled),
                Err(JobError::Failed(message)) => return Ok(Err(failure_note(&message))),
            };
            let (texts, aligned) = apply_punctuation(window, &output);
            if aligned * 100 >= window.len() * MIN_ALIGNED_PERCENT {
                accepted = Some(texts);
                break;
            }
        }
        match accepted {
            Some(texts) => punctuated.extend(texts),
            None => return Ok(Err(TOO_MANY_CHANGES.to_string())),
        }
    }
    Ok(Ok(punctuated))
}

// Troca o texto das palavras pelo pontuado; os tempos não mudam. Em
// `Ok(Err(frase))` nada foi alterado, e a frase diz por quê.
pub(crate) async fn punctuate(
    ctx: &JobCtx,
    key: &str,
    model: &str,
    language: &str,
    words: &mut [TimedWord],
) -> Result<Result<(), String>, JobError> {
    let original: Vec<String> = words.iter().map(|w| w.text.clone()).collect();
    let system = system_prompt(language);
    let system = system.as_str();
    let total = original.chunks(WINDOW_WORDS).count() as i64;
    let result = punctuate_windows(&original, move |index, text| {
        ctx.progress("punctuating", index as i64, total);
        async move { summarize::summarize(ctx, key, model, system, &text, Some(0.0)).await }
    })
    .await?;
    Ok(result.map(|punctuated| {
        for (word, text) in words.iter_mut().zip(punctuated) {
            word.text = text;
        }
    }))
}

#[cfg(test)]
mod tests {
    use std::cell::RefCell;

    use super::*;

    fn strings(text: &str) -> Vec<String> {
        text.split_whitespace().map(str::to_string).collect()
    }

    fn run<F, Fut>(original: &[String], ask: F) -> Result<Result<Vec<String>, String>, JobError>
    where
        F: FnMut(usize, String) -> Fut,
        Fut: Future<Output = Result<String, JobError>>,
    {
        tauri::async_runtime::block_on(punctuate_windows(original, ask))
    }

    // Um "modelo" que só põe maiúscula no começo e ponto no fim da janela.
    fn sentence(text: &str) -> String {
        let mut chars = text.chars();
        let first = chars
            .next()
            .map(|c| c.to_uppercase().collect::<String>())
            .unwrap_or_default();
        format!("{}{}.", first, chars.as_str())
    }

    #[test]
    fn accepts_punctuation_and_capital_letters() {
        let original = strings("bonjour à tous aujourd'hui on fait du pain vous êtes prêts");
        let (result, aligned) = apply_punctuation(
            &original,
            "Bonjour à tous ! Aujourd'hui, on fait du pain. Vous êtes prêts ?",
        );
        assert_eq!(
            result,
            vec![
                "Bonjour",
                "à",
                "tous !",
                "Aujourd'hui,",
                "on",
                "fait",
                "du",
                "pain.",
                "Vous",
                "êtes",
                "prêts ?"
            ]
        );
        assert_eq!(aligned, original.len());
    }

    #[test]
    fn a_changed_word_keeps_the_original_text() {
        let original = strings("le levain a ete nourri hier soir");
        // "ete" corrigido para "été" e "soir" trocado por "matin".
        let (result, aligned) = apply_punctuation(&original, "Le levain a été nourri hier matin.");
        assert_eq!(
            result,
            vec!["Le", "levain", "a", "ete", "nourri", "hier", "soir"]
        );
        assert_eq!(aligned, 5);
    }

    #[test]
    fn extra_and_missing_words_never_change_the_list() {
        let original = strings("on pétrit la pâte dix minutes");
        let (result, aligned) =
            apply_punctuation(&original, "Alors, on pétrit bien la pâte dix minutes.");
        assert_eq!(
            result,
            vec!["on", "pétrit", "la", "pâte", "dix", "minutes."]
        );
        assert_eq!(aligned, 6);

        let (result, aligned) = apply_punctuation(&original, "On pétrit la pâte.");
        assert_eq!(
            result,
            vec!["On", "pétrit", "la", "pâte.", "dix", "minutes"]
        );
        assert_eq!(aligned, 4);
    }

    #[test]
    fn an_empty_or_runaway_answer_changes_nothing() {
        let original = strings("on laisse reposer");
        assert_eq!(apply_punctuation(&original, ""), (original.clone(), 0));
        assert_eq!(apply_punctuation(&original, "  \n "), (original.clone(), 0));
        let runaway = "on laisse reposer ".repeat(3);
        assert_eq!(
            apply_punctuation(&original, &runaway),
            (original.clone(), 0)
        );
        assert_eq!(apply_punctuation(&[], "Bonjour."), (Vec::new(), 0));
    }

    #[test]
    fn every_word_keeps_its_letters_whatever_the_answer_is() {
        let original = strings("un deux trois quatre cinq six sept huit neuf dix");
        for answer in [
            "Un, deux, trois. Quatre cinq six sept huit neuf dix !",
            "dix neuf huit sept six cinq quatre trois deux un",
            "Un deux deux trois trois quatre",
            "**Un** _deux_ (trois) quatre… cinq; six: sept — huit neuf dix",
            "One two three four five six seven eight nine ten.",
        ] {
            let (result, aligned) = apply_punctuation(&original, answer);
            assert_eq!(result.len(), original.len(), "{answer}");
            assert!(aligned <= original.len(), "{answer}");
            for (after, before) in result.iter().zip(&original) {
                assert_eq!(normalize(after), normalize(before), "{answer}");
            }
        }
    }

    #[test]
    fn markdown_emphasis_from_the_model_is_dropped() {
        let original = strings("on pétrit la pâte");
        let (result, aligned) = apply_punctuation(&original, "**On** _pétrit_ `la` ** pâte.");
        assert_eq!(result, vec!["On", "pétrit", "la", "pâte."]);
        assert_eq!(aligned, 4);
    }

    #[test]
    fn long_text_goes_window_by_window() {
        let original: Vec<String> = (0..WINDOW_WORDS * 2 + 100)
            .map(|i| format!("mot{}", i))
            .collect();
        let asked = RefCell::new(Vec::new());
        let result = run(&original, |index, text| {
            asked.borrow_mut().push((index, text.split(' ').count()));
            async move { Ok(sentence(&text)) }
        });
        let Ok(Ok(punctuated)) = result else {
            panic!("the pass should be accepted");
        };
        assert_eq!(
            *asked.borrow(),
            vec![(0, WINDOW_WORDS), (1, WINDOW_WORDS), (2, 100)]
        );
        assert_eq!(punctuated.len(), original.len());
        assert_eq!(punctuated[0], "Mot0");
        assert_eq!(
            punctuated[WINDOW_WORDS - 1],
            format!("mot{}.", WINDOW_WORDS - 1)
        );
        assert_eq!(punctuated[WINDOW_WORDS], format!("Mot{}", WINDOW_WORDS));
        assert_eq!(
            punctuated[original.len() - 1],
            format!("mot{}.", original.len() - 1)
        );
    }

    #[test]
    fn a_window_that_fails_is_asked_once_more() {
        let original = strings("on enfourne le pain à huit heures du matin sans attendre");
        let calls = RefCell::new(0);
        let result = run(&original, |_, text| {
            *calls.borrow_mut() += 1;
            let first = *calls.borrow() == 1;
            async move {
                Ok(if first {
                    "Voici le texte corrigé.".to_string()
                } else {
                    sentence(&text)
                })
            }
        });
        let Ok(Ok(punctuated)) = result else {
            panic!("the second answer should be accepted");
        };
        assert_eq!(*calls.borrow(), 2);
        assert_eq!(
            punctuated.join(" "),
            "On enfourne le pain à huit heures du matin sans attendre."
        );
    }

    #[test]
    fn two_bad_answers_discard_the_whole_pass() {
        let original: Vec<String> = (0..WINDOW_WORDS + 10)
            .map(|i| format!("mot{}", i))
            .collect();
        let calls = RefCell::new(0);
        let result = run(&original, |index, text| {
            *calls.borrow_mut() += 1;
            async move {
                Ok(if index == 0 {
                    sentence(&text)
                } else {
                    "Résumé : dix mots.".to_string()
                })
            }
        });
        let Ok(Err(reason)) = result else {
            panic!("the pass should be discarded");
        };
        assert_eq!(reason, "The model changed too many words.");
        // A primeira janela passou; a segunda foi pedida duas vezes.
        assert_eq!(*calls.borrow(), 3);
    }

    #[test]
    fn nine_in_ten_words_must_match() {
        let original = strings("un deux trois quatre cinq six sept huit neuf dix");
        let accepted = run(&original, |_, _| async {
            Ok("Un deux trois quatre cinq six sept huit neuf onze.".to_string())
        });
        let Ok(Ok(punctuated)) = accepted else {
            panic!("nine of ten matching words are enough");
        };
        assert_eq!(
            punctuated.join(" "),
            "Un deux trois quatre cinq six sept huit neuf dix"
        );
        let refused = run(&original, |_, _| async {
            Ok("Un deux trois quatre cinq six sept huit onze douze.".to_string())
        });
        assert!(matches!(refused, Ok(Err(_))));
    }

    #[test]
    fn an_api_error_discards_the_pass_with_its_first_line() {
        let original = strings("on sort le pain du four");
        let calls = RefCell::new(0);
        let result = run(&original, |_, _| {
            *calls.borrow_mut() += 1;
            async {
                Err(JobError::Failed(
                    "Your OpenRouter credits are out. Add credits, then Resume.\n\n402 — {\"error\":\"…\"}".to_string(),
                ))
            }
        });
        let Ok(Err(reason)) = result else {
            panic!("the pass should be discarded");
        };
        assert_eq!(
            reason,
            "Your OpenRouter credits are out. Add credits, then Resume."
        );
        // Erro da chamada não ganha nova tentativa.
        assert_eq!(*calls.borrow(), 1);
    }

    #[test]
    fn an_empty_answer_has_its_own_sentence() {
        let original = strings("on sort le pain du four");
        let result = run(&original, |_, _| async {
            Err(JobError::Failed(summarize::NO_CONTENT.to_string()))
        });
        let Ok(Err(reason)) = result else {
            panic!("the pass should be discarded");
        };
        assert_eq!(reason, "The model returned an empty answer.");
    }

    #[test]
    fn cancelling_stops_the_job() {
        let original = strings("on sort le pain du four");
        let result = run(&original, |_, _| async { Err(JobError::Cancelled) });
        assert!(matches!(result, Err(JobError::Cancelled)));
    }
}
