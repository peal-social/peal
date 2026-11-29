pub use crate::prelude::*;

/// A field of a platform's options, or of a lookup's input. A property that is null does not apply to the field.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct FieldDescription {
    /// The types of file a `media` field may name, as `image/jpeg`. Empty for any other type.
    #[serde(rename = "contentTypes")]
    #[serde(default)]
    pub content_types: Vec<String>,
    /// Characters refused anywhere in a text.
    #[serde(rename = "forbiddenCharacters")]
    #[serde(default)]
    pub forbidden_characters: Vec<String>,
    /// What the platform does when the field is left out. Null when it says nothing.
    #[serde(rename = "ifLeftOut")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub if_left_out: Option<FieldDefault>,
    /// The lookup that answers the values the field takes on an account. Null when there is none.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub lookup: Option<LookupName>,
    /// The largest file a `media` field may name, in bytes.
    #[serde(rename = "maxByteSize")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub max_byte_size: Option<i64>,
    /// The longest text, in code points. For a `textList`, the length of all its texts together, as the platform counts them.
    #[serde(rename = "maxLength")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub max_length: Option<i64>,
    /// The largest whole number. For a `mentionList`, the most accounts it names; for a `textList`, the most texts it holds.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub maximum: Option<i64>,
    /// The smallest whole number.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub minimum: Option<i64>,
    /// The field's name, as the options or the lookup's input write it.
    #[serde(default)]
    pub name: String,
    /// A regular expression the whole text matches. For a `textList`, each of its texts matches it.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub pattern: Option<String>,
    /// For an option, whether scheduling the post needs it (a draft may lack it). For a lookup's input, whether running the lookup needs it.
    #[serde(default)]
    pub required: bool,
    /// What the field holds.
    pub r#type: FieldType,
    /// The values a `choice` field takes. Empty for any other type.
    #[serde(default)]
    pub values: Vec<String>,
}

impl FieldDescription {
    pub fn builder() -> FieldDescriptionBuilder {
        <FieldDescriptionBuilder as Default>::default()
    }
}

#[derive(Clone, PartialEq, Default, Debug)]
#[non_exhaustive]
pub struct FieldDescriptionBuilder {
    content_types: Option<Vec<String>>,
    forbidden_characters: Option<Vec<String>>,
    if_left_out: Option<FieldDefault>,
    lookup: Option<LookupName>,
    max_byte_size: Option<i64>,
    max_length: Option<i64>,
    maximum: Option<i64>,
    minimum: Option<i64>,
    name: Option<String>,
    pattern: Option<String>,
    required: Option<bool>,
    r#type: Option<FieldType>,
    values: Option<Vec<String>>,
}

impl FieldDescriptionBuilder {
    pub fn content_types(mut self, value: Vec<String>) -> Self {
        self.content_types = Some(value);
        self
    }

    pub fn forbidden_characters(mut self, value: Vec<String>) -> Self {
        self.forbidden_characters = Some(value);
        self
    }

    pub fn if_left_out(mut self, value: FieldDefault) -> Self {
        self.if_left_out = Some(value);
        self
    }

    pub fn lookup(mut self, value: LookupName) -> Self {
        self.lookup = Some(value);
        self
    }

    pub fn max_byte_size(mut self, value: i64) -> Self {
        self.max_byte_size = Some(value);
        self
    }

    pub fn max_length(mut self, value: i64) -> Self {
        self.max_length = Some(value);
        self
    }

    pub fn maximum(mut self, value: i64) -> Self {
        self.maximum = Some(value);
        self
    }

    pub fn minimum(mut self, value: i64) -> Self {
        self.minimum = Some(value);
        self
    }

    pub fn name(mut self, value: impl Into<String>) -> Self {
        self.name = Some(value.into());
        self
    }

    pub fn pattern(mut self, value: impl Into<String>) -> Self {
        self.pattern = Some(value.into());
        self
    }

    pub fn required(mut self, value: bool) -> Self {
        self.required = Some(value);
        self
    }

    pub fn r#type(mut self, value: FieldType) -> Self {
        self.r#type = Some(value);
        self
    }

    pub fn values(mut self, value: Vec<String>) -> Self {
        self.values = Some(value);
        self
    }

    /// Consumes the builder and constructs a [`FieldDescription`].
    /// This method will fail if any of the following fields are not set:
    /// - [`content_types`](FieldDescriptionBuilder::content_types)
    /// - [`forbidden_characters`](FieldDescriptionBuilder::forbidden_characters)
    /// - [`name`](FieldDescriptionBuilder::name)
    /// - [`required`](FieldDescriptionBuilder::required)
    /// - [`r#type`](FieldDescriptionBuilder::r#type)
    /// - [`values`](FieldDescriptionBuilder::values)
    pub fn build(self) -> Result<FieldDescription, BuildError> {
        Ok(FieldDescription {
            content_types: self
                .content_types
                .ok_or_else(|| BuildError::missing_field("content_types"))?,
            forbidden_characters: self
                .forbidden_characters
                .ok_or_else(|| BuildError::missing_field("forbidden_characters"))?,
            if_left_out: self.if_left_out,
            lookup: self.lookup,
            max_byte_size: self.max_byte_size,
            max_length: self.max_length,
            maximum: self.maximum,
            minimum: self.minimum,
            name: self.name.ok_or_else(|| BuildError::missing_field("name"))?,
            pattern: self.pattern,
            required: self
                .required
                .ok_or_else(|| BuildError::missing_field("required"))?,
            r#type: self
                .r#type
                .ok_or_else(|| BuildError::missing_field("r#type"))?,
            values: self
                .values
                .ok_or_else(|| BuildError::missing_field("values"))?,
        })
    }
}
