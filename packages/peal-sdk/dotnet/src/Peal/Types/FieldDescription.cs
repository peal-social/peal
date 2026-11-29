using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using OneOf;
using Peal.Core;

namespace Peal;

/// <summary>
/// A field of a platform's options, or of a lookup's input. A property that is null does not apply to the field.
/// </summary>
[Serializable]
public record FieldDescription : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The types of file a `media` field may name, as `image/jpeg`. Empty for any other type.
    /// </summary>
    [JsonPropertyName("contentTypes")]
    public IEnumerable<string> ContentTypes { get; set; } = new List<string>();

    /// <summary>
    /// Characters refused anywhere in a text.
    /// </summary>
    [JsonPropertyName("forbiddenCharacters")]
    public IEnumerable<string> ForbiddenCharacters { get; set; } = new List<string>();

    /// <summary>
    /// What the platform does when the field is left out. Null when it says nothing.
    /// </summary>
    [JsonPropertyName("ifLeftOut")]
    public OneOf<bool, double, string>? IfLeftOut { get; set; }

    /// <summary>
    /// The lookup that answers the values the field takes on an account. Null when there is none.
    /// </summary>
    [JsonPropertyName("lookup")]
    public LookupName? Lookup { get; set; }

    /// <summary>
    /// The largest file a `media` field may name, in bytes.
    /// </summary>
    [JsonPropertyName("maxByteSize")]
    public long? MaxByteSize { get; set; }

    /// <summary>
    /// The longest text, in code points. For a `textList`, the length of all its texts together, as the platform counts them.
    /// </summary>
    [JsonPropertyName("maxLength")]
    public int? MaxLength { get; set; }

    /// <summary>
    /// The largest whole number. For a `mentionList`, the most accounts it names; for a `textList`, the most texts it holds.
    /// </summary>
    [JsonPropertyName("maximum")]
    public int? Maximum { get; set; }

    /// <summary>
    /// The smallest whole number.
    /// </summary>
    [JsonPropertyName("minimum")]
    public int? Minimum { get; set; }

    /// <summary>
    /// The field's name, as the options or the lookup's input write it.
    /// </summary>
    [JsonPropertyName("name")]
    public required string Name { get; set; }

    /// <summary>
    /// A regular expression the whole text matches. For a `textList`, each of its texts matches it.
    /// </summary>
    [JsonPropertyName("pattern")]
    public string? Pattern { get; set; }

    /// <summary>
    /// For an option, whether scheduling the post needs it (a draft may lack it). For a lookup's input, whether running the lookup needs it.
    /// </summary>
    [JsonPropertyName("required")]
    public required bool Required { get; set; }

    /// <summary>
    /// What the field holds.
    /// </summary>
    [JsonPropertyName("type")]
    public required FieldType Type { get; set; }

    /// <summary>
    /// The values a `choice` field takes. Empty for any other type.
    /// </summary>
    [JsonPropertyName("values")]
    public IEnumerable<string> Values { get; set; } = new List<string>();

    [JsonIgnore]
    public ReadOnlyAdditionalProperties AdditionalProperties { get; private set; } = new();

    void IJsonOnDeserialized.OnDeserialized() =>
        AdditionalProperties.CopyFromExtensionData(_extensionData);

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
